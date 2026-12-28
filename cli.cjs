#!/usr/bin/env node
"use strict";

const { readFileSync } = require("node:fs");
const { parseArgs } = require("node:util");
const Replay = require("./assets/engine.js");

const help = `Subnet Replay  |  Offline timeout checks for Bittensor validators

  node cli.cjs <events.jsonl|--sample> --budget-ms N [--max-drop-pct P] [--json]

  --sample          Use the built-in synthetic trace instead of a file.
  --budget-ms N     Replay a positive timeout in milliseconds.
  --max-drop-pct P  Fail if more than P% of recorded successes would be lost.
                    P ranges from 0 to 100. Equality passes.
  --json            Print one aggregate JSON object for CI.
  -h, --help        Show this help.

The drop rate is 100 × dropped / successes. A tighter deadline can remove
successes. A longer deadline never recovers recorded failures.

Exit codes
  0  Report produced, gate passed or disabled
  1  Gate failed or no successes to evaluate with the gate enabled
  2  Invalid arguments, unreadable file or invalid trace

Examples
  node cli.cjs --sample --budget-ms 1200
  node cli.cjs events.jsonl --budget-ms 1200 --max-drop-pct 5 --json`;

function decimal(value) {
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) ? Number(value) : NaN;
}

function run() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      sample: { type: "boolean" },
      "budget-ms": { type: "string" },
      "max-drop-pct": { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
  if (values.help) {
    console.log(help);
    return 0;
  }
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Repeated option --${token.name}`);
    seen.add(token.name);
  }
  if (positionals.length !== (values.sample ? 0 : 1)) {
    throw new Error("Provide either one JSONL file or --sample");
  }
  const budgetMs = decimal(values["budget-ms"]);
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new Error("--budget-ms requires a positive number of milliseconds");
  }
  const maxDropPct = values["max-drop-pct"] === undefined ? null : decimal(values["max-drop-pct"]);
  if (maxDropPct !== null && !(maxDropPct >= 0 && maxDropPct <= 100)) {
    throw new Error("--max-drop-pct must be a percentage from 0 to 100");
  }
  const rows = values.sample
    ? Replay.sample()
    : Replay.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(positionals[0])));
  const { miners, blocks, ...summary } = Replay.analyze(rows, budgetMs);
  const dropPct = summary.success ? 100 * summary.dropped / summary.success : null;
  let gate = "disabled";
  if (maxDropPct !== null) {
    if (dropPct === null) gate = "inconclusive";
    else gate = dropPct > maxDropPct ? "fail" : "pass";
  }
  if (values.json) {
    const source = values.sample ? "sample" : "file";
    console.log(JSON.stringify({ source, budgetMs, ...summary, dropPct, maxDropPct, gate }));
  } else {
    const { total, success, kept, dropped, timeouts, errors, p50, p95 } = summary;
    const latency = success ? `p50 ${p50} ms, p95 ${p95} ms` : "no successful calls";
    // Avoid displaying an apparent tie on a failing check close to the limit.
    const rounded = dropPct?.toFixed(2);
    const rate = gate === "fail" && Number(rounded) <= maxDropPct ? dropPct : rounded;
    const fraction = success ? `${rate}% of successes` : "drop rate unavailable";
    const limit = maxDropPct === null ? "" : ` (maximum ${maxDropPct}%)`;
    console.log([
      `Subnet Replay  |  ${values.sample ? "synthetic sample" : "local trace"}  |  ${budgetMs} ms`,
      `Observed    ${total} calls, ${success} successful, ${timeouts} timeouts, ${errors} other errors`,
      `Latency     ${latency}`,
      `Replay      ${kept} kept, ${dropped} dropped (${fraction})`,
      `Gate        ${gate.toUpperCase()}${limit}`
    ].join("\n"));
  }
  return gate === "fail" || gate === "inconclusive" ? 1 : 0;
}

try {
  process.exitCode = run();
} catch (error) {
  console.error(`Subnet Replay: ${error.message}\nRun node cli.cjs --help for usage.`);
  process.exitCode = 2;
}
