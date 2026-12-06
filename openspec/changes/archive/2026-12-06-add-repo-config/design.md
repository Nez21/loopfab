## Context

Flags carry everything today, with env fallbacks for the model and agent image. Workflows (a later change) will need a place to live, and the build already treats manifests and tests as trusted inputs read from the base.

## Goals / Non-Goals

**Goals:** one strict, versioned file for repository settings; settings that can't be changed by uncommitted edits or by the agent.

**Non-Goals:** user-level config; host settings (base URL, key, DNS) in the file; workflows and routing, which come in `add-workflow-runner`.

## Decisions

- **Read from the base commit.** `git cat-file` on `<base>:.loopfab/config.yaml`. A resumed run reads its recorded base, so its settings stay stable. A dirty config file is already refused by the clean-worktree rule for new runs.
- **Strict decoding.** YAML errors, several documents, duplicate keys, aliases, an empty file and unknown keys refuse the run, naming the path. `version: 1` is required. Files above 64 KiB are refused.
- **Precedence.** Flag, env (`LOOPFAB_MODEL`, `LOOPFAB_AGENT_IMAGE`), config, built-in default. A required setting without a source (model, agent image, build check command) refuses the run and names all three sources.
- **Check image.** `--check-image` applies to the stage being run; `build.check.image` applies to builds; both fall back to the agent image.
- **Protection.** Any path under `.loopfab/` is a protected check input for builds. The spec stage publishes only the change folder, so it needs no rule.
- **Where.** A module in `apps/cli`; stations keep receiving resolved values.

## Risks / Trade-offs

- A new dependency → `yaml` has no dependencies and is pinned exactly.
- Settings now come from several places → `loopfab status` stays unchanged; refusals name every source.

## Migration Plan

Existing flags keep working; without a config file nothing changes.
