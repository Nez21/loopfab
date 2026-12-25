# Design

## Context

`agentSettings` in `apps/cli/src/settings.ts` resolves model, image, timeout, size and egress, and `specSettings`, `buildSettings`, `reviewSettings` and `verifySettings` each call it. `agentAccess` turns the result into the VM spec and the bound Codex agent, which the stations use for every turn. So a stage already has its own settings object; only the config behind it is shared. The workflow runner resolves the settings of all its stages before the first step.

## Goals / Non-Goals

**Goals:**

- One place resolves the order, and stations stay unaware of it.
- Room for overrides per agent within a stage.

**Non-Goals:**

- Per-stage flags or environment variables.
- Per-stage DNS, base URL or key. They stay host settings.

## Decisions

- **`<stage>.agent` rather than `agent.stages.<stage>`.** Each stage already has a section, so its settings stay together, and the two levels share one schema. Resolution is per key: `{ ...config.agent, ...config[stage]?.agent }`, which is safe because the decoded config omits unset keys.
- **Later per-agent overrides get a sibling key.** Something like `review.agents.judge` can take the same schema and inherit from `review.agent`. Nothing is reserved now; the strict schema refuses it until it exists.
- **Flags and environment variables still win for all stages.** It keeps the documented order. The alternative, letting a stage beat `LOOPFAB_MODEL`, would make the variable mean different things per key.
- **`allow` replaces.** Merging would leave no way to close a stage. `dependencies.agentNetwork` stays as the fallback for repositories that use it, and the model endpoint is always added by `agentVm`.
- **The check image fallback follows the stage.** Spec, build and verify checks without an image of their own use the agent image, which is now the stage's.
- **Instructions are a Codex option, not prompt text.** `makeCodexAgent` gets `instructions` and passes `-c developer_instructions=<JSON string>` on `exec` and `exec resume`, quoted like the existing `model` override. Prepending to the prompt would need a rule for resumed conversations and would mix repository text with station prompts. The 16 KiB cap keeps the argument well under the Linux limit.
- **Instruction files load next to the config.** One loader lists `.loopfab/stages/` at the base commit and validates every entry, so a workflow refuses a bad file before its first step. `Prepared` and the review and verify scopes carry the result to `agentSettings`. Builds that touch `.loopfab/` already end `gate-changed`.
- **The recorder looks up the model by stage.** The run note holds a model per stage, since a workflow resolves all stages up front and a single value would keep only the last. Each `turn.ended` takes the model of its stage. The entry-level `model` is removed without a compatibility path; nothing is released.

## Risks / Trade-offs

- [An exported `LOOPFAB_MODEL` silently hides every stage model] → The example config and CHANGELOG say so, and `loopfab stats <id>` shows the model each step used.
- [`agent.allow` drops the registry a repository had through `agentNetwork`] → The example config states that the first list set wins.
- [Instructions can weaken a reviewer] → They come from the base commit, like the review rules, so a candidate cannot add them for its own review.
- [The config digest does not cover instruction files] → The entry records the base commit, which identifies them.
- [Unit tests cannot show that the pinned Codex honours `developer_instructions` on resume] → One task checks it with the real image.
