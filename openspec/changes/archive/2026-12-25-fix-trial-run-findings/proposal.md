## Why

A trial run with a real agent showed three defects. In a repository without an OpenSpec project, the spec stage started a VM and spent an agent turn before it ended `planning-failed`, because the propose skill stops when it finds no project. `loopfab stats` showed unknown tokens for the archive step, which has no agent turns. The agent also looked for the EGM shared resources in the wrong folder on every run.

## What Changes

- `loopfab spec` and workflows with a spec step refuse a new run whose base commit has no OpenSpec project, before any VM starts.
- `loopfab stats` shows zero tokens when no turn ran.
- The spec prompts name the folder of the EGM shared resources.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/spec`: refuses a run without an OpenSpec project.
- `cli/stats`: tells no turns apart from unreported usage.

## Impact

`apps/cli` (preflight, workflow preparation, stats), `packages/adapters/spec-egm-openspec` (project detection, prompt), `examples/README.md` and `CHANGELOG.md`.
