# Tasks

## 1. Codex adapter

- [x] 1.1 Add optional `instructions` to `CodexOptions` and pass it as a `developer_instructions` override on first and resumed turns. Verify: adapter tests see it on both invocations, unchanged for text with quotes, backslashes, newlines and `model="other"`, and see the old arguments without it.
- [x] 1.2 Check with the pinned Codex image that a first and a resumed turn both follow the instructions. Verify: a real run where the instructions ask for a marker word shows it in both answers; if no key is available, report the task as open.

## 2. Config and settings

- [x] 2.1 In `config.ts`, add `allow` to the agent schema and an `agent` section to `spec`, `build`, `review` and `verify`. Verify: `config.test.ts` accepts both levels and an empty `allow`, and refuses `review.agent.judge`, `build.agent.allow: [registry.npmjs.org]` and `review.agent.cpus: 0` by path.
- [x] 2.2 Make `agentSettings` take the stage and resolve flag, environment, stage, top level, default for each key, with `allow` falling back to `dependencies.agentNetwork`. Name `<stage>.agent.<key>` in missing-source messages. Verify: settings tests for every scenario of "Configure the agent of a stage" and "Limit the network of agent VMs", the four-source message, and the check image fallback.
- [x] 2.3 Describe the stage sections, `allow` and the `LOOPFAB_MODEL` precedence in `examples/full/.loopfab/config.yaml` and `apps/cli/AGENTS.md`. Verify: `examples.test.ts` passes and covers one stage override.

## 3. Stage instructions

- [x] 3.1 Add the loader for `.loopfab/stages/` at a commit. Verify: tests for no folder, one file, a worktree-only file, an unknown name, a symlink, invalid UTF-8, a blank file and a file over 16 KiB.
- [x] 3.2 Load the files in preflight, the workflow runner and the review and verify scopes, and pass the stage's text through `agentAccess`. Verify: a workflow test sees the build text on build and repair turns and not on review turns, and a bad file exits 2 before any VM starts.
- [x] 3.3 Add `examples/full/.loopfab/stages/review.md` and document the folder in the example config and `apps/cli/AGENTS.md`. Verify: `examples.test.ts` loads it.

## 4. Telemetry

- [x] 4.1 Note the model per stage, record it on each turn and remove it from the entry. Verify: a telemetry test with two stages and two models.
- [x] 4.2 Show models per stage and step in `loopfab stats <id>` and drop the invocation's model column. Verify: `stats.test.ts` with one step run by two models.

## 5. Integration

- [x] 5.1 Add the `CHANGELOG.md` entry, with the telemetry change marked breaking, and run `pnpm check`. Verify: it exits 0.
