# Proposal: add cli run

## Why

The build station, the Codex adapter and the sandbox work, but nothing runs them together. M1 ends with `loopfab run issue.md` on a real repository.

## What Changes

- New app `apps/cli` with `loopfab run <issue>`.
- Before any VM starts, the command checks the host and repository and refuses with a reason: not a Git repository, a dirty worktree, no `HEAD` commit, submodules, an existing `loopfab/<id>` branch, missing Git identity, a missing API key, a base URL that is not HTTPS, or a host without KVM.
- The command builds the agent VM from the Responses API base URL, binds the key to that host only, and runs one build with the Codex adapter.
- Each run that reaches the build writes a report under the repository's Git directory and exits with a code that tells published, quota and other outcomes apart.

## Capabilities

- `cli/run` (new): run one build turn from an issue file.

## Impact

New app `@loopfab/cli`. New dependency `@effect/platform-node` 4.1.5 for the Node runtime and CLI services.
