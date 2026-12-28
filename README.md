# Subnet Replay

**How much can a Bittensor validator shorten its timeout without disproportionately excluding slower miners?** Replay Dendrite response metadata locally, inspect the affected UIDs, and check a loss limit before deploying a configuration change.

[Watch the 44-second walkthrough](docs/walkthrough.mp4) · [Capture a batch](adapter/README.md) · [Read the project pitch](docs/pitch.md)

![Subnet Replay showing synthetic calls and the impact of a 1,200 ms timeout](docs/dashboard.png)

## Try the prototype

Download this repository and extract the ZIP. Open `index.html` in a modern browser. If your browser restricts local scripts, run `python3 -m http.server 8765 --bind 127.0.0.1` from the extracted directory and visit `http://127.0.0.1:8765/`. There are no package installs, API keys, wallet connections or external services.

1. The deterministic synthetic trace covers 48 blocks, 24 miners and 1,152 calls with a 3,000 ms deadline. Of those calls, 1,084 succeeded. The rest were 50 timeouts and 18 other errors.
2. At 1,200 ms the replay loses 151 of the successes (13.93%). Select block 5,341,232 to locate 11 of those losses. The table and export follow the selection. Summary numbers stay global.
3. Clear the selection and look at UID 13. It loses 38 of its 45 successes. This is a reason to inspect affected peers even when the aggregate looks acceptable.
4. Choose a 5% loss limit and press **Apply**. The minimum timeout is 1,549 ms. It keeps 1,030 successes. Dropping another millisecond would violate the limit.
5. Export the miner table as CSV, or download **Sample JSONL** to exercise the importer. Imports start at the largest recorded timeout so the original outcome is visible.

## Put the same check in CI

Use Node.js 20+ from the repository root. These two examples straddle the exact 5% boundary on the sample.

```sh
node cli.cjs --sample --budget-ms 1549 --max-drop-pct 5
# PASS, 54 / 1084 = 4.98%, exit 0
node cli.cjs --sample --budget-ms 1548 --max-drop-pct 5
# FAIL, 55 / 1084 = 5.07%, exit 1
```

With a real trace, run `node cli.cjs events.jsonl --budget-ms 1200 --max-drop-pct 5 --json`. A missing limit produces a report only. The gate compares the unrounded loss percentage. An enabled gate with zero successes returns 1 (inconclusive). Bad inputs return 2. A successful report or passing gate returns 0. The CLI loads the file into memory.

## Record your own data

See [Python adapter and pinned SDK references](adapter/README.md). Capture each batch from a non-streaming, non-deserialized Dendrite query in your existing validator. Record the block and target order before awaiting the result. The adapter writes these six fields only.

```json
{"block":5341200,"netuid":42,"uid":17,"status":200,"latency_ms":702.5,"timeout_ms":3000}
```

Use one JSON object per line, one subnet per file, UTF-8, no headers or blank lines. Repeated calls count separately. Block is a nonnegative safe integer. Both IDs are integers from 0 to 65,535. Status is 100–599 or 0 for missing status. A 200 requires finite nonnegative client latency. A failure can have null latency. The original timeout must be finite and positive. The browser caps imports at 10 MiB and 100,000 rows. Exported CSVs include UIDs and block numbers. Review files before sharing.

## What the estimate means

A 200 response is kept unless **both** its original timeout and its recorded latency exceed the proposed budget. Equality keeps the response. A success with local overhead beyond its configured deadline therefore survives replay at that original deadline. Recorded failures stay failed. Status 408 is a timeout. All remaining failures are other errors.

For each successful request, the minimum retained budget is the smaller of observed latency and the original timeout. The dashboard sorts those values. For N successes and an allowed loss of P percent, it selects rank N − floor(N × P / 100), rounds up to whole milliseconds, and enforces a 1 ms minimum. The reported p50 and p95 use nearest ranks on the original success latencies. The chart groups consecutive observed blocks into at most 48 columns. Missing blocks contribute no calls.

The overall success rate divides kept successes by all calls. The loss rate divides newly lost successes by original successes. Tightening a deadline may also change network load, retries and later observations. This model holds those effects fixed. It cannot infer unobserved completions or predict changes to weights, rewards or emissions. Use a representative sample and verify decisions on a later capture. UIDs may be reassigned, so split traces at registration changes.

## Verify from a clean checkout

Node.js 20+ and Python 3.10+ are enough. No SDK installation is needed for the synthetic tests.

```sh
node --test tests/*.test.cjs
python3 -m unittest -v adapter.test_subnet_replay
python3 -m unittest discover -s tests -p 'test_*.py'
```

The suites check parser boundaries, timing and grouping rules, command output and exit codes, adapter field minimization, and the complete Python-to-CLI path. The browser and CLI share `assets/engine.js`. The prototype has been checked using synthetic responses and a source review of the Bittensor SDK. A live validator trial remains outstanding.

## Origin and scope

Prepared during the 2026 Bittensor Global Hackathon for Track 2, Developer Tools & Infrastructure. The code, tests, sample generator and walkthrough were created for this submission with substantial AI assistance from OpenAI Codex. The prototype uses no prior project code. It reads a six-field trace and never updates a validator, chain configuration or wallet.

MIT license. See [LICENSE](LICENSE).
