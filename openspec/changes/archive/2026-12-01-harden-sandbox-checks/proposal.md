# Proposal

## Why

Verifying `add-sandbox-package` after it was archived found five gaps between its specs and the code. Three scenarios have no test that proves them. One rule is written down but not enforced: the bundle folder must never be under a mount. One scenario still uses the old wording. All five are small, and the sandbox should match its spec before stages are built on it.

## What Changes

- Reserve the guest folder the workspace uses for bundles (`/tmp/loopfab`). A VM spec that mounts that folder, a folder inside it, or a folder that contains it (such as `/tmp`) fails as an invalid spec before anything boots. Today such a mount is accepted. `exportBundle` then runs `rm -rf /tmp/loopfab` against it, and the bundle is written onto the host or into a read-only mount. **BREAKING** for any caller that mounts `/tmp`. No caller does yet.
- Smoke test: search the VM's filesystem for the real secret value, not just the environment.
- Smoke test: when an echo endpoint is configured, send the secret placeholder to it and check that the bound host receives the real value.
- Smoke test: check that the certificate an allowed host presents inside the VM comes from the sandbox CA, by connecting with that CA as the only trusted one.
- Unit test: a file whose mode changes (made executable) is included in the commit.
- Fix the "Too many files" scenario in `sandbox/output` so it talks about entries (files and folders), the same as its requirement.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sandbox/microvm`: "Explicit mounts only" gains a reserved guest path that no mount may equal, contain or sit inside.
- `sandbox/output`: "Exports are bounded" gets its "Too many files" scenario reworded to entries. Behaviour does not change.

## Impact

- `packages/sandbox/src/spec.ts`: one more cross-field check in `validateSpec`. `SandboxFake` and the live service both use it.
- `packages/sandbox/src/spec.ts`: `BUNDLE_DIRECTORY` moves here and is the single source of the reserved path; `workspace.ts` imports it and `index.ts` keeps exporting it. Guest paths with a trailing slash are rejected so `/tmp/` cannot bypass the check.
- `packages/sandbox/src/__tests__/`: new cases in `spec.test.ts`, `workspace.test.ts` and `smoke.test.ts`.
- `packages/sandbox/AGENTS.md`: documents the reserved path and the new optional smoke variable.
- No dependency changes. No existing caller mounts `/tmp`.
