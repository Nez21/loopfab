## 1. Station

- [x] 1.1 Add `lead.ts`: lead report schema, shard acceptance with caps, prompt; replace the grouping turn in `led` and `large` and pass the brief to shard rounds. Verify with acceptance unit tests and station tests for briefs, caps and fallback.
- [x] 1.2 Add lens groups: triggers, one round after the shards with shard findings confirmed, anchoring over every reviewed file. Verify with station tests.
- [x] 1.3 Add `judge.ts`: report schema, drop and cluster acceptance, verdict, prompt; run it instead of filters and aggregation in `led` and `large`. Verify with unit tests and station tests for drops, protected findings, clusters, failure, quota and resume.

## 2. CLI

- [x] 2.1 Print the verdict and lens groups in review output and status. Verify with CLI tests.
- [x] 2.2 Extend the review smoke with scripted lead and judge turns.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, run `pnpm check`, archive.
