/* Subnet Replay. The engine is shared by the browser and the Node test suite. */
(function (root) {
  "use strict";

  const fields = ["block", "netuid", "uid", "status", "latency_ms", "timeout_ms"];
  const finite = Number.isFinite;
  const integer = Number.isSafeInteger;

  function validate(row, index, netuid) {
    function fail(message) {
      throw new Error("Line " + (index + 1) + ": " + message);
    }
    if (row === null || typeof row !== "object" || Array.isArray(row)) {
      fail("expected one JSON object per line");
    }
    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(row, field)) fail("missing " + field);
    }
    for (const field of Object.keys(row)) {
      if (!fields.includes(field)) fail("unexpected field " + field);
    }
    if (!integer(row.block) || row.block < 0) fail("block must be a nonnegative safe integer");
    for (const field of ["netuid", "uid"]) {
      if (!integer(row[field]) || row[field] < 0 || row[field] > 65535) {
        fail(field + " must be an integer from 0 to 65535");
      }
    }
    if (index && row.netuid !== netuid) fail("all rows must use netuid " + netuid);
    if (!integer(row.status) || (row.status !== 0 && (row.status < 100 || row.status > 599))) {
      fail("status must be 0 or an integer from 100 to 599");
    }
    if (row.latency_ms === null) {
      if (row.status === 200) fail("latency_ms is required for status 200");
    } else if (!finite(row.latency_ms) || row.latency_ms < 0) {
      fail("latency_ms must be a finite nonnegative number");
    }
    if (!finite(row.timeout_ms) || row.timeout_ms <= 0) fail("timeout_ms must be a finite positive number");
  }

  function parse(text) {
    if (typeof text !== "string") throw new TypeError("Expected JSONL text");
    if (!text.trim()) throw new Error("Expected at least one JSONL record");
    const lines = text.split(/\r?\n/);
    if (lines[lines.length - 1] === "") lines.pop();
    const rows = [];
    for (const [i, line] of lines.entries()) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error("Line " + (i + 1) + ": invalid JSON, expected one object per line");
      }
      validate(row, i, rows[0]?.netuid);
      // JSON.parse keeps only the last instance of a key. Our flat schema
      // permits only numeric or null values, so every colon separates a field.
      if (line.split(":").length !== fields.length + 1) {
        throw new Error("Line " + (i + 1) + ": duplicate JSON field");
      }
      rows.push(row);
    }
    return rows;
  }

  function bucket() {
    return { total: 0, success: 0, kept: 0, dropped: 0, timeouts: 0, errors: 0, latencies: [] };
  }

  function getBucket(groups, id) {
    if (!groups.has(id)) groups.set(id, bucket());
    return groups.get(id);
  }

  function record(group, row, budgetMs) {
    group.total++;
    if (row.status === 200) {
      group.success++;
      group.latencies.push(row.latency_ms);
      // Only a tighter deadline can remove an observed success. At the original
      // deadline, preserve the recorded outcome even if timing includes overhead.
      if (budgetMs < row.timeout_ms && row.latency_ms > budgetMs) group.dropped++;
      else group.kept++;
    } else if (row.status === 408) {
      group.timeouts++;
    } else {
      group.errors++;
    }
  }

  function finish({ latencies, ...counts }) {
    latencies.sort((a, b) => a - b);
    const rank = q => latencies.length ? latencies[Math.ceil(q * latencies.length) - 1] : null;
    return { ...counts, p50: rank(0.5), p95: rank(0.95) };
  }

  function summarize(groups, key) {
    return Array.from(groups, ([id, group]) => ({ [key]: id, ...finish(group) }))
      .sort((a, b) => a[key] - b[key]);
  }

  function analyze(rows, budgetMs) {
    if (!Array.isArray(rows) || !rows.length) throw new Error("Expected at least one record");
    if (!finite(budgetMs) || budgetMs <= 0) throw new RangeError("budgetMs must be a finite positive number");
    const all = bucket(), miners = new Map(), blocks = new Map();
    for (const [i, row] of rows.entries()) {
      validate(row, i, rows[0]?.netuid);
      // One row is one call, including any repeats for a given UID and block.
      record(all, row, budgetMs);
      record(getBucket(miners, row.uid), row, budgetMs);
      record(getBucket(blocks, row.block), row, budgetMs);
    }
    return { ...finish(all), miners: summarize(miners, "uid"), blocks: summarize(blocks, "block") };
  }

  // Deterministic synthetic observations. No data comes from a live subnet.
  function sample() {
    let seed = 420024;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const rows = [];
    for (let i = 0; i < 48; i++) {
      const congested = i >= 30 && i <= 35;
      const load = congested ? 630 : (i >= 13 && i < 21 ? 220 : 0);
      for (let uid = 0; uid < 24; uid++) {
        const base = 205 + ((uid * 7) % 24) * 31 + (uid % 8 === 5 ? 405 : 0);
        const latency = Math.round(base + load + 180 * (random() + random() - 0.6)
          + (random() < 0.045 ? 450 + 750 * random() : 0));
        const outcome = random();
        const status = outcome < (congested ? 0.16 : 0.025) ? 408
          : outcome > 0.986 ? 503 : outcome > 0.98 ? 0 : 200;
        rows.push({
          block: 5341200 + i, netuid: 42, uid, status,
          latency_ms: status === 408 ? 3000 : status === 0 ? null
            : status === 503 ? Math.round(40 + 160 * random()) : Math.min(latency, 2999),
          timeout_ms: 3000
        });
      }
    }
    return rows;
  }

  const api = Object.freeze({ parse, analyze, sample });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.Replay = api;
})(globalThis);
