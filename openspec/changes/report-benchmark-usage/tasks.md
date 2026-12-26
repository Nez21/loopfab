# Tasks

## 1. Usage per step

- [ ] 1.1 Count usage per step in the meter, print it with the total against the limit after each step, and store `steps` in results. Tests: a line with cached tokens, a review that runs twice, parallel reviewers in one step, a judge step, and a step without usage.

## 2. Unfinished trials

- [ ] 2.1 Store trials cut short by the limit, quota or a failure as unfinished, and keep their transcripts and last build. Tests: limit in a repair and in a judge, quota, a failed VM after a turn, no entry when no turn ended, none after an interruption, and no temporary folder left.
- [ ] 2.2 List unfinished trials in the comparison and leave them out of counts, means and missing trials. Tests: only an unfinished trial, the same trial finished later, and one of an old version left out.

## 3. Trials that cannot fit

- [ ] 3.1 Refuse a first trial that cannot fit before any VM starts, warn in `--plan`, stop before a later one, and choose the closing line after the limit. Tests: same limit, higher `--max-tokens`, later trial, quota attempt that does not block, and both closing lines.

## 4. Docs and checks

- [ ] 4.1 Update the comments of `examples/full/.loopfab/benchmarks/fixes/suite.yaml` (limits, unfinished trials, and that one trial on a real repository can use millions of tokens), `apps/cli/AGENTS.md` and `CHANGELOG.md`. `examples.test.ts` passes and `pnpm check` exits 0.
