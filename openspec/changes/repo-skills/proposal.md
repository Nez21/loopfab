# Proposal

## Why

A repository can give a stage extra instructions, but they are in every turn whether or not they apply. Longer know-how, such as how to write a migration or run the test database, fits a skill: the agent sees one line and opens the rest when needed. Codex already finds skills in the repository's `.agents/skills`, but those are the same for every stage and are read from the tree under work, so a candidate can change them. The idea comes from the skills of Warp's Open Factory Spec.

## What Changes

- `.loopfab/skills/<name>/SKILL.md` is a skill for every agent stage, and `.loopfab/skills/@<stage>/<name>/SKILL.md` one for `spec`, `build`, `review` or `verify` only. A stage skill replaces a shared one with the same name. Other files in the folder come with the skill.
- Skills are read from the base commit and mounted read-only in every agent VM of the stage, outside the workspace. Check VMs do not get them.
- An invalid skill exits 2 before any VM starts, since Codex skips it without a message.

Out of scope: skills from other repositories, an allow-list of skills in the config, turning off the skills Codex ships with or finds in the workspace.

## Capabilities

### New Capabilities

- `cli/skills`: where repository skills live, which stage gets them, and what is refused.

### Modified Capabilities

- `agents/codex`: name the guest folder where Codex finds skills the caller mounts.

## Impact

- `apps/cli`: a loader next to `instructions.ts`, preflight, the workflow runner, the review and verify scopes, `agent.ts`.
- `packages/attempt` and the spec station: the places that create agent VMs add the caller's mounts.
- `packages/adapters/agent-codex`: one exported path.
- `examples/full`, `CHANGELOG.md`, `AGENTS.md` files.
- Repositories without `.loopfab/skills/` keep their behaviour. The agent image does not change.
