"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { parse, analyze, sample } = require("../assets/engine.js");

function row(overrides) {
  return { block: 1, netuid: 42, uid: 3, status: 200, latency_ms: 100, timeout_ms: 3000, ...overrides };
}

function jsonl(rows) {
  return rows.map(r => JSON.stringify(r)).join("\n");
}

test("plain script and CommonJS provide the same three functions", () => {
  const page = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../assets/engine.js"), "utf8"), page);
  assert.deepEqual(Object.keys(page.Replay).sort(), ["analyze", "parse", "sample"]);
  assert.equal(page.Replay.analyze(page.Replay.parse(jsonl([row()])), 100).kept, 1);
  assert.equal(globalThis.Replay.parse, parse);
});

test("JSONL accepts LF or CRLF, a final newline, fractional milliseconds and boundary values", () => {
  const rows = [
    row({ netuid: 65535, uid: 0, block: 0, latency_ms: 0, timeout_ms: 0.1 }),
    row({ netuid: 65535, uid: 65535, status: 100, latency_ms: null }),
    row({ netuid: 65535, status: 599, latency_ms: 0.375 }),
    row({ netuid: 65535, status: 0, latency_ms: null })
  ];
  assert.deepEqual(parse(jsonl(rows)), rows);
  assert.deepEqual(parse(jsonl(rows).replaceAll("\n", "\r\n") + "\r\n"), rows);
});

test("empty, malformed, missing, duplicate and extra fields fail with a line number", () => {
  for (const empty of ["", "  ", "\n"]) assert.throws(() => parse(empty), /at least one/i);
  const good = jsonl([row()]);
  for (const bad of ["null", "[]", "false", "{", "{}", good + ",", " ", '{"uid":42,' + good.slice(1)]) {
    assert.throws(() => parse(good + "\n" + bad + "\n" + good), /Line 2:/);
  }
  assert.throws(() => parse(jsonl([row({ uid: undefined })])), /Line 1: missing uid/);
  assert.throws(() => parse(jsonl([row({ payload: "private" })])), /Line 1: unexpected field/);
});

test("strict numeric validation excludes coercion, overflows and null success latency", () => {
  for (const [field, values] of Object.entries({
    block: [-1, 0.5, 2 ** 53, "1"],
    netuid: [-1, 1.5, 65536, true],
    uid: [-1, 1.5, 65536, "0"],
    status: [-1, 1, 99, 600, 200.01, "200", null],
    latency_ms: [null, -1, false, "12"],
    timeout_ms: [0, -1, null, "100"]
  })) {
    for (const value of values) {
      assert.throws(() => parse(jsonl([row({ [field]: value })])), new RegExp("Line 1: " + field));
    }
  }
  assert.throws(() => parse(jsonl([row()]).replace("3000", "1e999")), /timeout_ms/);
  assert.throws(() => parse(jsonl([row({ status: 408, latency_ms: -1 })])), /latency_ms/);
});

test("a trace is confined to a single subnet even when supplied as rows", () => {
  const mixed = [row({ netuid: 0 }), row()];
  assert.throws(() => parse(jsonl(mixed)), /Line 2: .*netuid 0/);
  assert.throws(() => analyze(mixed, 100), /Line 2: .*netuid 0/);
});

test("analysis rejects missing observations and invalid budgets", () => {
  assert.throws(() => analyze([], 100), /at least one/i);
  for (const budget of [0, -1, Infinity, NaN, "1", null, undefined]) {
    assert.throws(() => analyze([row()], budget), /budgetMs/);
  }
});

test("only successes beyond a tighter deadline are lost, including per-call timeout differences", () => {
  const rows = [
    row({ latency_ms: 100 }),
    row({ latency_ms: 100.01 }),
    row({ timeout_ms: 100, latency_ms: 101 }),
    row({ timeout_ms: 90, latency_ms: 101 }),
    row({ status: 408, latency_ms: 5 }),
    row({ status: 503, latency_ms: 1 }),
    row({ status: 0, latency_ms: null }),
    row({ status: 201, latency_ms: 90 })
  ];
  const { miners, blocks, ...stats } = analyze(rows, 100);
  assert.deepEqual(stats, { total: 8, success: 4, kept: 3, dropped: 1, timeouts: 1, errors: 3, p50: 100.01, p95: 101 });
  assert.deepEqual(miners, [{ uid: 3, ...stats }]);
  assert.deepEqual(blocks, [{ block: 1, ...stats }]);
  const relaxed = analyze(rows, 4000);
  assert.equal(relaxed.kept, 4);
  assert.equal(relaxed.timeouts, 1);
  assert.equal(relaxed.errors, 3);
});

test("nearest ranks are computed over observed successful calls, independent of budget", () => {
  const rows = Array.from({ length: 20 }, (_, i) => row({ latency_ms: 20 - i }));
  rows.push(row({ status: 408, latency_ms: 3000 }));
  for (const budget of [2, 20, 10000]) {
    const { p50, p95 } = analyze(rows, budget);
    assert.deepEqual([p50, p95], [10, 19]);
  }
});

test("sorts group identifiers numerically, preserves repeated calls, handles all-failure groups", () => {
  const failure = row({ uid: 11, block: 12, status: 408, latency_ms: null });
  const rows = Object.freeze([Object.freeze(failure), row({ uid: 2, block: 2 }), failure]);
  const { miners, blocks } = analyze(rows, 1200);
  const failed = { total: 2, success: 0, kept: 0, dropped: 0, timeouts: 2, errors: 0, p50: null, p95: null };
  assert.deepEqual(miners.map(r => r.uid), [2, 11]);
  assert.deepEqual(blocks.map(r => r.block), [2, 12]);
  assert.deepEqual(miners[1], { uid: 11, ...failed });
  assert.deepEqual(blocks[1], { block: 12, ...failed });
  assert.equal(analyze([failure], 1).p95, null);
});

test("synthetic trace is reproducible and both groupings reconcile to the full trace", () => {
  const rows = sample();
  assert.deepEqual(rows, sample());
  assert.deepEqual(rows, parse(jsonl(rows)));
  assert.ok(rows.every(r => r.netuid === 42 && r.timeout_ms === 3000));
  const { miners, blocks, ...stats } = analyze(rows, 1200);
  assert.deepEqual(stats, { total: 1152, success: 1084, kept: 933, dropped: 151, timeouts: 50, errors: 18, p50: 795, p95: 1549 });
  assert.equal(miners.length, 24);
  assert.equal(blocks.length, 48);
  for (const groups of [miners, blocks]) {
    for (const field of ["total", "success", "kept", "dropped", "timeouts", "errors"]) {
      assert.equal(groups.reduce((sum, group) => sum + group[field], 0), stats[field]);
    }
    for (const group of groups) {
      assert.equal(group.total, group.success + group.timeouts + group.errors);
      assert.equal(group.success, group.kept + group.dropped);
    }
  }
  assert.equal(blocks.slice(30, 36).reduce((n, b) => n + b.timeouts, 0), 25);
  assert.equal(analyze(rows, 3000).dropped, 0);
});
