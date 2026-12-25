# Proposal

## Why

Every stage of a run uses the same model, image, VM size and network access, although a review and a build need different things. `loopfab stats` now shows what each stage costs, so a repository can act on it: a cheaper model for one stage, more memory for another, no registry access for reviewers. The idea comes from the workers of Warp's Open Factory Spec.

## What Changes

- `spec`, `build`, `review` and `verify` in `.loopfab/config.yaml` accept an `agent:` section with the same keys as the top-level `agent:`. A key set there wins over the top-level one for that stage; unset keys inherit. Flags and environment variables still win over both, for every stage.
- Both levels accept a new key `allow`, the `host:port` pairs agent VMs may reach besides the model endpoint. A list replaces the inherited one, so `allow: []` closes a stage. Without any `allow`, `dependencies.agentNetwork` works as before.
- `.loopfab/stages/<stage>.md` holds extra instructions for every agent turn of that stage. It is read from the base commit, so the agent cannot change it for its own run.
- **BREAKING:** telemetry entries record the model on each turn instead of once per invocation, since a workflow can now use several. `loopfab stats <id>` shows models per stage and step.

Out of scope: a different agent within one stage (for example the review judge), named runners, a second harness, repository skills. The `agent:` section of a stage stays that stage's default, so per-agent overrides can be added beside it later without changing its meaning.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/config`: stage `agent:` sections, `allow`, stage instruction files, the setting order and VM sizing.
- `agents/codex`: pass caller instructions to every turn, apart from the prompt.
- `cli/stats`: record and show the model per turn.

## Impact

- `apps/cli`: `config.ts`, `settings.ts`, `agent.ts`, `telemetry.ts`, `stats.ts`, preflight and the workflow runner.
- `packages/adapters/agent-codex`: one new option. Contracts and stations do not change.
- `examples/full`, `CHANGELOG.md`, `AGENTS.md` files.
- Existing config files keep their behaviour.
