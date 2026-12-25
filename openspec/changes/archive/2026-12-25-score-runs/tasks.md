# Tasks

Apply and archive `keep-transcripts` first.

## 1. Score log

- [x] 1.1 Turn the log code of `packages/adapters/state-gitref/src/telemetry.ts` into a shared append-only log and add a `Scores` service in `packages/contracts` with a fake and `makeGitScores`; the telemetry tests pass unchanged, and new tests cover two appends, no log, concurrent appends, both refusals and an unchanged telemetry ref.

## 2. Score station

- [x] 2.1 Move the diff and changed-file inputs of `checkConformance` to `packages/attempt` with no change in behaviour; the verify station tests pass.
- [x] 2.2 Add `packages/stations/score` with an `AGENTS.md`; tests cover the prompt (rubric, labels without scores, issue, spec folder, oversized diff, transcripts of a stage, no mention of them otherwise), a declared label, an unknown label, a missing report, an agent error, quota, a VM that cannot start, and unchanged branches.

## 3. Command

- [x] 3.1 Load scorers from `HEAD` with a frontmatter helper shared with `skills.ts`; tests cover a valid file and each refusal in `specs/cli/score`, and the skill tests pass.
- [x] 3.2 Add `score.agent` to the config and resolve it; tests cover the fallback to `agent`, the flags, and that instructions and skills do not reach the judge.
- [x] 3.3 Find the base, build commit, spec folder and issue digest of a workflow run or a standalone build; tests cover an archived run, a run without a build, a missing commit, a run without a spec with and without transcripts, an edited issue, the turns of one stage over two steps, and turns of an older run left out.
- [x] 3.4 Add `loopfab score` with `--scorer`, `--issue`, `--json` and the agent flags; tests cover the printed result, stored entries, every exit code, a store failure, a stage scorer without transcripts, and quota on the second scorer.
- [x] 3.5 Check that the telemetry entry of `score` has one turn per scorer with stage, step and model, and show scores in `loopfab stats <id>`; tests cover the three scenarios in `specs/cli/stats` and unchanged `--json` output.

## 4. Docs and real run

- [x] 4.1 Add `examples/full/.loopfab/scorers/scope.md`, a scorer with `target: build`, and `score.agent` to the example config, with notes on the judge's model and on comparing several scores; `examples.test.ts` loads all of them. Update the `AGENTS.md` files of the changed packages.
- [x] 4.2 Score a finished run in a trial repository with a real agent, three times with one scorer, once with a `target: build` scorer, and score a run without a spec; record the labels and what they cost.
- [x] 4.3 Add the `CHANGELOG.md` entry; `pnpm check` exits 0.
