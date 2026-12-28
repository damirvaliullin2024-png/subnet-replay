# Subnet Replay

**Track 2 · Developer Tools & Infrastructure**

A validator maintainer wants faster query rounds. A shorter deadline saves waiting time but can exclude useful miners. A latency percentile alone cannot tell the maintainer which peers will disappear from successful responses.

Subnet Replay takes six fields from each Bittensor Dendrite call. It shows the before-and-after success rate, ranks the UIDs most affected by a proposed deadline, and finds the shortest deadline within a chosen loss limit. The dashboard and CI check run on the same local engine. Operators can keep their requests, answers and credentials out of the replay.

On the synthetic example, a 1,200 ms deadline drops 151 of 1,084 successful replies. A single UID accounts for 38 of the losses. A 1,549 ms deadline keeps losses below 5% on that trace. These numbers demonstrate the workflow. Live performance needs a validator pilot.

## Reaching the first users

Start with maintainers of inference subnets that adjust timeout settings as models and hardware change. Offer the Python adapter and a reproducible CI example in validator starter projects. Invite three independent operators to evaluate one proposed change on a local capture, then compare the prediction to a later holdout window. Collect aggregate errors only with permission.

Measure time to the first report, absolute prediction error in percentage points, and the number of configuration reviews that catch a concentrated loss before deployment. An early pilot should also check whether UID reassignment and workload mix require additional segmentation.

Keep the local dashboard, adapter and CLI open source. If maintainers use the check repeatedly, test demand for paid integration support and self-hosted team reports across validator fleets. Start with a supervised pilot and measure willingness to pay before building a hosted service.
