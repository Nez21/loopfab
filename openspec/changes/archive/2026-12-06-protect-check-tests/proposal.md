# Proposal: protect check tests

## Why

The check judges a candidate by running the repository's own tests. The agent can edit or delete those tests and still pass the check. The protected-input list also misses files that change how the check installs and runs: `pnpm-workspace.yaml`, `.npmrc` and `nx.json`.

## What Changes

- `pnpm-workspace.yaml`, `.npmrc` and `nx.json` become protected inputs.
- Test files already in the base become protected: modifying, deleting or renaming one reports `gate-changed`. Adding a new test file stays allowed.

## Capabilities

- `stations/build`: protected inputs include workspace configuration and existing tests.

## Impact

`@loopfab/build`. A work item that needs an existing test changed now ends as `gate-changed` and needs a person to make that change.
