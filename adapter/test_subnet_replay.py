"""Synthetic, offline checks for the Dendrite adapter."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from adapter.subnet_replay import record_batch


def synapse(status=200, elapsed=0.1838):
    return SimpleNamespace(
        prompt="private prompt",
        payload=object(),
        timeout=30,
        axon=SimpleNamespace(status_code=200, process_time=0.0001),
        dendrite=SimpleNamespace(
            status_code=status, process_time=elapsed,
            ip="192.0.2.1", hotkey="private hotkey", status_message="private data",
        ),
    )


class ObservationTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "events.jsonl"

    def record(self, **changes):
        args = dict(block=123, netuid=42, uids=[17], responses=[synapse()], timeout_s=3)
        args.update(changes)
        return record_batch(self.path, **args)

    def rows(self):
        return [json.loads(line) for line in self.path.read_text().splitlines()]

    def test_exact_allowlist_and_dendrite_units(self):
        self.assertEqual(self.record(), 1)
        self.assertEqual(self.rows(), [
            dict(block=123, netuid=42, uid=17, status=200, latency_ms=183.8, timeout_ms=3000)
        ])
        self.assertTrue(self.path.read_bytes().endswith(b"\n"))
        if os.name == "posix":
            self.assertEqual(self.path.stat().st_mode & 0o077, 0)

    def test_order_and_append_with_sdk_string_values(self):
        self.record(block=0, netuid=0, uids=[0], responses=[synapse("200", "0")])
        responses = [synapse("408", None), synapse(503, 0.125), synapse(504, None)]
        self.assertEqual(self.record(uids=iter([90, 8, 41]), responses=iter(responses)), 3)
        self.assertEqual([(r["uid"], r["status"], r["latency_ms"]) for r in self.rows()],
                         [(0, 200, 0), (90, 408, None), (8, 503, 125), (41, 504, None)])

    def test_missing_status_and_missing_failed_latency(self):
        missing = [None, SimpleNamespace(dendrite=None), synapse(None, None)]
        for value in (99, 600, "oops", True, 200.5):
            missing.append(synapse(value, None))
        self.record(uids=range(len(missing)), responses=missing)
        for row in self.rows():
            self.assertEqual((row["status"], row["latency_ms"]), (0, None))
        for value in ("NaN", "inf", "1e308", -0.5, True, "N/A"):
            self.record(responses=[synapse(403, value)])
            row = self.rows()[-1]
            self.assertEqual((row["status"], row["latency_ms"]), (403, None))

    def test_never_infer_status_from_timing(self):
        self.record(uids=[7, 9], responses=[synapse(408, 0.4), synapse(200, 3.1)])
        self.assertEqual([(r["status"], r["latency_ms"]) for r in self.rows()],
                         [(408, 400), (200, 3100)])

    def test_identifier_limits(self):
        self.record(block=2**53 - 1, netuid=65535, uids=[65535])
        row = self.rows()[0]
        self.assertEqual((row["block"], row["netuid"], row["uid"]),
                         (2**53 - 1, 65535, 65535))

    def test_empty_batch_and_validation_before_append(self):
        self.assertEqual(self.record(uids=[], responses=[]), 0)
        self.assertFalse(self.path.exists())
        self.record()
        before = self.path.read_bytes()
        errors = [
            dict(uids=[1, 2]), dict(responses=[synapse(), synapse()]),
            dict(block=True), dict(netuid=-1), dict(uids=[1.5]),
            dict(block=2**53), dict(netuid=65536), dict(uids=[65536]),
            dict(responses=["unexpected deserialized payload"]),
        ]
        for value in (None, float("nan"), -1, float("inf"), "x", False, 1e308):
            errors.append(dict(responses=[synapse(), synapse(200, value)], uids=[5, 6]))
            errors.append(dict(timeout_s=value))
        errors.append(dict(timeout_s=0))
        for case in errors:
            with self.subTest(case=case):
                with self.assertRaises(ValueError):
                    self.record(**case)
                self.assertEqual(self.path.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
