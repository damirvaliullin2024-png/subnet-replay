"""Append minimal Dendrite response metadata to local JSONL. Python 3.10+."""

import json
import math
import operator
import os
from collections.abc import Iterable
from typing import Any


def _integer(value: Any, name: str, limit: int) -> int:
    # Also accepts integer scalars from SDK metagraphs without importing NumPy.
    try:
        number = operator.index(value)
    except TypeError:
        raise ValueError(f"{name} must be a nonnegative integer") from None
    if isinstance(value, bool) or not 0 <= number <= limit:
        raise ValueError(f"{name} must be an integer in [0, {limit}]")
    return number


def _status(value: Any) -> int:
    if isinstance(value, str):
        if len(value) != 3 or not value.isascii() or not value.isdigit():
            return 0
        value = int(value)
    return value if isinstance(value, int) and 100 <= value <= 599 else 0


def _milliseconds(seconds: Any) -> float | None:
    if isinstance(seconds, bool):
        return None
    try:
        ms = float(seconds) * 1000
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(ms) or ms < 0:
        return None
    # Keep nanosecond precision and suppress floating point conversion noise.
    return round(ms, 6)


def _private_file(path: str, flags: int) -> int:
    return os.open(path, flags, 0o600)


def record_batch(
    path: str | os.PathLike,
    *,
    block: int,
    netuid: int,
    uids: Iterable[int],
    responses: Iterable[Any],
    timeout_s: float,
) -> int:
    """Append one event per requested UID and return the number of events.

    Pass non-streaming, deserialize=False responses in target order. Use the
    exact timeout passed to Dendrite. Validate the entire batch before opening
    the file. The caller owns file rotation and serialization across writers.
    """
    block = _integer(block, "block", 2**53 - 1)
    netuid = _integer(netuid, "netuid", 65535)
    timeout_ms = _milliseconds(timeout_s)
    if not timeout_ms:
        raise ValueError("timeout_s must convert to finite positive milliseconds")

    lines = []
    for uid, response in zip(uids, responses, strict=True):
        uid = _integer(uid, "uid", 65535)
        if response is not None and not hasattr(response, "dendrite"):
            raise ValueError("expected a raw Synapse, use deserialize=False")
        terminal = response.dendrite if response is not None else None
        status = _status(getattr(terminal, "status_code", None))
        elapsed = _milliseconds(getattr(terminal, "process_time", None))
        if status == 200 and elapsed is None:
            raise ValueError("missing or invalid process_time on successful response")
        event = {
            "block": block,
            "netuid": netuid,
            "uid": uid,
            "status": status,
            "latency_ms": elapsed,
            "timeout_ms": timeout_ms,
        }
        lines.append(json.dumps(event, separators=(",", ":"), allow_nan=False) + "\n")

    if lines:
        with open(path, "a", encoding="utf-8", opener=_private_file) as stream:
            stream.write("".join(lines))
    return len(lines)
