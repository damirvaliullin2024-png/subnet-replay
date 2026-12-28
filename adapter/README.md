# Capture a validator batch

The adapter uses the Python 3.10+ standard library. In your existing Bittensor validator, pass it the results of a normal non-streaming query. Capture the target IDs before awaiting the response so that a later metagraph refresh cannot change their order.

```python
import asyncio
from adapter.subnet_replay import record_batch


async def query_with_trace(dendrite, metagraph, positions, request, block):
    # Use indices from one stable metagraph snapshot and the query's chain block.
    indices = list(positions)
    targets = [metagraph.axons[i] for i in indices]
    uids = [int(metagraph.uids[i]) for i in indices]
    netuid = int(metagraph.netuid)
    timeout_s = 3.0
    responses = await dendrite.forward(
        axons=targets, synapse=request, timeout=timeout_s, deserialize=False
    )
    await asyncio.to_thread(
        record_batch, "events.jsonl", block=block, netuid=netuid,
        uids=uids, responses=responses, timeout_s=timeout_s
    )
    return responses
```

The example returns raw synapses. If your scorer expects deserialized answers, call each response's `deserialize()` after recording. For an existing query, add just the recording step and use its actual timeout. A single target should still be passed as a list.

### What gets written

```json
{"block":123,"netuid":42,"uid":17,"status":200,"latency_ms":183.8,"timeout_ms":3000.0}
```

- The caller supplies the block (0 through 2⁵³ − 1), subnet ID and ordered UIDs (both 0 through 65,535). A UID can be reassigned, so compare short windows within one subnet.
- `dendrite.status_code` supplies the HTTP code. Only 200 means success and 408 means timeout. Other codes such as 504 remain distinct. A missing response, missing terminal or invalid code yields 0.
- `dendrite.process_time` measures client elapsed time, including local and network overhead. It can be absent on errors. Failed requests with no valid measurement get `null`. The requested timeout is recorded separately. Seconds convert to milliseconds, rounded to six decimal places.
- A mismatched batch, missing successful latency, invalid identifier, invalid timeout or deserialized payload raises before opening the file. The function returns the number of rows appended.

Use a dedicated local file with one writer. Handle I/O errors in your validator and rotate traces between runs. On POSIX, new files are created with owner-only permissions. Existing permissions are unchanged. The six fields exclude payloads, addresses, keys and error messages. Block and UID combinations can still reveal queried peers. Review any trace before sharing.

### SDK references and checks

Verified against Bittensor [v10.5.0](https://github.com/RaoFoundation/bittensor/releases/tag/v10.5.0). See [metagraph UID and axon order](https://github.com/RaoFoundation/bittensor/blob/b9af04ad3452dde398460d464598837313226101/bittensor/core/metagraph.py#L725-L760), [ordered batch dispatch](https://github.com/RaoFoundation/bittensor/blob/b9af04ad3452dde398460d464598837313226101/bittensor/core/dendrite.py#L514-L535), [elapsed time and deserialization](https://github.com/RaoFoundation/bittensor/blob/b9af04ad3452dde398460d464598837313226101/bittensor/core/dendrite.py#L560-L602) and [success and timeout definitions](https://github.com/RaoFoundation/bittensor/blob/b9af04ad3452dde398460d464598837313226101/bittensor/core/synapse.py#L519-L555).

From the repository root, run `python -m unittest -v adapter.test_subnet_replay`. Tests use synthetic responses and run offline. No live validator was used.
