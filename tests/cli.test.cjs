"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const cli = join(__dirname, "..", "cli.cjs");
function run(exitCode, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, exitCode, `${args.join(" ")}\n${result.stderr}\n${result.stdout}`);
  if (exitCode === 2) {
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Subnet Replay:/);
    return result.stderr;
  }
  assert.equal(result.stderr, "");
  return args.includes("--json") ? JSON.parse(result.stdout) : result.stdout;
}

function trace(t, ...lines) {
  const dir = mkdtempSync(join(tmpdir(), "subnet-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test trace.jsonl");
  writeFileSync(path, lines.join("\r\n") + "\r\n");
  return path;
}

function event(status, latency_ms = null, timeout_ms = 3000) {
  return JSON.stringify({ block: 42, netuid: 1, uid: 7, status, latency_ms, timeout_ms });
}

test("help and sample work offline, without a local input file", () => {
  assert.match(run(0, "--help"), /--max-drop-pct/);
  const report = run(0, "--sample", "--budget-ms", "1200");
  assert.match(report, /synthetic sample/);
  assert.match(report, /1152 calls/);
  assert.match(report, /DISABLED/);
});

test("the built-in sample is deterministic and fails a tight gate", () => {
  const report = run(1, "--sample", "--budget-ms", "1200", "--max-drop-pct", "5", "--json");
  assert.deepEqual(report, {
    source: "sample", budgetMs: 1200, total: 1152, success: 1084,
    kept: 933, dropped: 151, timeouts: 50, errors: 18, p50: 795, p95: 1549,
    dropPct: 100 * 151 / 1084, maxDropPct: 5, gate: "fail"
  });
});

test("only recorded successes enter the denominator, and equality passes", t => {
  const file = trace(t, event(200, 1200), event(200, 1201), event(408), event(503));
  const report = run(0, file, "--json", "--budget-ms", "1200", "--max-drop-pct", "50");
  assert.deepEqual(report, {
    source: "file", budgetMs: 1200, total: 4, success: 2, kept: 1, dropped: 1,
    timeouts: 1, errors: 1, p50: 1200, p95: 1201,
    dropPct: 50, maxDropPct: 50, gate: "pass"
  });
  assert.equal(run(1, file, "--budget-ms", "1200", "--max-drop-pct", "49.99", "--json").gate, "fail");
});

test("the gate evaluates the full rate before display rounding", t => {
  const file = trace(t, event(200, 1), event(200, 2), event(200, 3));
  const report = run(1, file, "--budget-ms", "2.5", "--max-drop-pct", "33.33", "--json");
  assert.equal(report.dropPct, 100 / 3);
  const zero = run(0, file, "--budget-ms", "3", "--max-drop-pct", "0", "--json");
  assert.equal(zero.gate, "pass");
});

test("no successes is inconclusive only when a gate is requested", t => {
  const file = trace(t, event(408), event(0));
  const report = run(0, file, "--budget-ms", "100", "--json");
  assert.equal(report.dropPct, null);
  assert.equal(report.maxDropPct, null);
  assert.equal(report.gate, "disabled");
  const gated = run(1, file, "--budget-ms", "100", "--max-drop-pct", "100", "--json");
  assert.equal(gated.gate, "inconclusive");
  assert.equal(gated.p95, null);
});

test("usage and data errors write only to stderr and return exit code 2", t => {
  const file = trace(t, event(200, 30), "{");
  assert.match(run(2, file, "--budget-ms", "10", "--json"), /Line 2/);
  run(2, file + ".missing", "--budget-ms", "10");
  run(2, file, "--sample", "--budget-ms", "10");
  run(2, "--budget-ms", "10");
  run(2, "--sample");
  for (const bad of ["0", "10ms", "Infinity", "0x100"]) {
    run(2, "--sample", "--budget-ms", bad);
  }
  for (const extra of [["--budget-ms", "100"], ["--unknown"], ["--max-drop-pct", "NaN"],
    ["--max-drop-pct", "101"], ["--max-drop-pct", "-1"]]) {
    run(2, "--sample", "--budget-ms", "10", ...extra);
  }
});
