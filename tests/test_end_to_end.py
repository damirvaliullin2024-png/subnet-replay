"""Public contract between the Python observer and the Node CLI, offline."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from adapter.subnet_replay import record_batch


class ReplayContract(unittest.TestCase):
    def test_batch_across_timeouts_and_failure_modes(self):
        def reply(code, duration):
            return SimpleNamespace(
                dendrite=SimpleNamespace(status_code=code, process_time=duration)
            )

        with tempfile.TemporaryDirectory() as folder:
            trace = Path(folder) / "local.jsonl"
            record_batch(
                trace, block=480, netuid=7, uids=[1, 2, 3, 4], timeout_s=2,
                responses=[reply(200, 0.5025), reply(200, 1.18), reply(408, None), None],
            )
            record_batch(
                trace, block=481, netuid=7, uids=[2], timeout_s=0.5,
                responses=[reply(200, 0.51)],
            )
            # One slow reply lost, but a recorded success at its original
            # 500 ms deadline is retained even with 10 ms of timing overhead.
            for budget, expected_exit, lost in [(502.5, 1, 1), (1180, 0, 0)]:
                proc = subprocess.run(
                    ["node", str(Path(__file__).resolve().parents[1] / "cli.cjs"),
                     str(trace), "--budget-ms", str(budget), "--max-drop-pct", "10",
                     "--json"], capture_output=True, text=True, timeout=15,
                )
                self.assertEqual(proc.returncode, expected_exit, proc.stderr)
                result = json.loads(proc.stdout)
                self.assertEqual(result["dropped"], lost)
                self.assertEqual(result["kept"], 3 - lost)
                self.assertEqual(result["timeouts"], 1)
                self.assertEqual(result["errors"], 1)
                self.assertEqual(result["p50"], 510)


if __name__ == "__main__":
    unittest.main()
