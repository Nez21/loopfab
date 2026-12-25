# Tasks

## 1. Codex adapter

- [x] 1.1 Export the guest skills folder from `agent-codex` and extend the smoke test with a skill mounted there. Verify: a real run finds the skill's code word on a first and a resumed turn, and a write to the mounted file fails; without a key, report the task as open.

## 2. Mounts

- [x] 2.1 Add `agentMounts` to `AttemptInput` and to every agent VM in `packages/attempt` and the spec station. Verify: station tests see the mount in the build session, a report turn, the spec orchestrator and a spec reviewer, and not in check, acceptance or dependency VMs.

## 3. Skills

- [x] 3.1 Add the loader for `.loopfab/skills/` at a commit, sharing the tree listing with `instructions.ts`. Verify: tests for every scenario of "Refuse invalid skill files" and "Refuse an invalid skill tree", each limit, no folder, a worktree-only skill, a binary file and an executable script.
- [x] 3.2 Merge shared and stage skills and write them to a temporary folder for the stage run. Verify: tests for the replaced skill, contents and executable bits, and that the folder is gone after success, failure and interruption.
- [x] 3.3 Load the skills in preflight, the workflow runner and the review and verify scopes, and pass the mount through `agentAccess`. Verify: a workflow test with a shared and a review skill sees the right folders per stage, and a bad skill exits 2 before any VM starts.
- [x] 3.4 Add `examples/full/.loopfab/skills/@review/` with one skill, and document the folder and the protected paths in the example config and `apps/cli/AGENTS.md`. Verify: `examples.test.ts` loads it.

## 4. Integration

- [x] 4.1 Add the `CHANGELOG.md` entry and run `pnpm check`. Verify: it exits 0.
