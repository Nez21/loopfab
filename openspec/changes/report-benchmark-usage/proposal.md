# Proposal

## Why

The first benchmark on loopfab itself used 4,506,623 tokens on one trial, reached its limit of 4,000,000 and left nothing: no result, no transcripts and no count per step. Nothing during the run showed that the limit was near. The closing advice to run the same command again would have started the same trial from zero with the same limit.

## What Changes

- `loopfab bench` prints tokens and cached tokens after each step of a trial, and the total against the limit.
- Trial results hold the usage of each step, so `--report --json` shows where the tokens went.
- A trial cut short by the limit, by quota or by a failure is stored as unfinished, with its usage per step. Its transcripts and last build are kept under its trial ID. It counts neither as a trial nor in any mean, and the comparison lists it.
- `bench` does not start a trial when an unfinished attempt at the same trial already used at least as many tokens as are left. As the first trial of a command this is refused (exit 2) before any VM starts; `--plan` says so too.
- After the limit, the closing line names the limit to raise when running the same command again cannot help.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/benchmarks`: progress shows usage, results hold usage per step, unfinished trials are kept and listed, and trials that cannot fit the limit are not started.

## Impact

- `apps/cli/src/bench.ts` and `benchmark-results.ts`, with their tests. `trial-repository.ts` is reused as it is.
- Entries in `refs/loopfab/benchmarks/<suite>` gain `steps`. `bench` is unreleased, so entries without it are not read and their trials count as missing.
- `CHANGELOG.md`, `apps/cli/AGENTS.md` and the comments of the example suite.
