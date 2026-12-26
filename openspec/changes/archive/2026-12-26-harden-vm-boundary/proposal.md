# Proposal

## Why

An audit found four places where code inside a VM can get past a check that loopfab relies on. A fetch command can smuggle files past the dependency bundle check into every later VM, Git settings the agent leaves behind run commands while loopfab commits, the API key is substituted into any header the agent chooses, and a test file name can be read as an option of the test runner.

## What Changes

- A dependency bundle is accepted only in the one tar format loopfab writes. PAX headers, other formats and data after the end of the archive are refused. Today a PAX `size` record makes `tar` unpack files that the check never saw.
- All processes of the fetch command are stopped before its files are packed.
- A cached bundle is checked before each use. One that fails the check is fetched again.
- The candidate is committed and exported with a Git folder that loopfab creates after the agent has stopped. The agent's `.git` settings, filters, attributes and exclude list no longer apply. Files that the agent hid through `.git/info/exclude` now appear in the candidate.
- Git commands that commit and export a candidate end after 10 minutes. Today they have no limit.
- The API key is substituted only in the `Authorization` header.
- Verify refuses new test files whose path starts with `-`. It does not run earlier test files whose path starts with `-` or contains whitespace, and reports the run as `blocked` with the path.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dependencies/cache`: the accepted bundle format, when the bundle is packed, and the check of cached bundles.
- `sandbox/workspace`: the Git settings used to commit and export, and their time limit.
- `sandbox/microvm`: a secret names the headers it may appear in.
- `stations/verify`: test paths that a runner could read as options.

## Impact

- `packages/dependencies` (`bundle.ts`, `delta.ts`), `packages/sandbox` (`workspace.ts`, `spec.ts`, `core.ts`, `microsandbox.ts`), `packages/stations/verify` (`intake.ts`, `run.ts`, `station.ts`), `apps/cli/src/agent.ts` and `CHANGELOG.md`.
- No new configuration, no new dependency and no change to stored records.
