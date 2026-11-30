# Proposal

## Why

Every untrusted step in loopfab (the Codex turn, the repo's `check`, later review and verify sessions) has to run inside a microVM, and the engine must never trust what comes back out. Results come out in two shapes: a commit (build changes the repo) and a folder (code review findings, research notes, the agent's submission). M1 cannot start until there is one library that boots a microsandbox VM with the right mounts, secret and network policy, runs commands in it, and hands either shape back without ever giving the agent a writable host folder. It is also the first package in the repo, so it brings the Effect foundation with it.

## What Changes

- Add the M1 dependency commit: Effect 4.1.5, `@effect/language-service` and `microsandbox` (with its platform package), pinned exactly through the pnpm catalog, plus the pnpm settings microsandbox's native addon needs. AGENTS.md's "validate external input with strict zod schemas" line becomes strict Effect Schema decoding. These need explicit approval before they land.
- Add `packages/sandbox` (`@loopfab/sandbox`, tag `type:lib`), which wraps the microsandbox TypeScript SDK as a `Sandbox` Effect service:
  - a preflight that reports whether this host can run microVMs (`/dev/kvm` on Linux, Apple Silicon on macOS) and prepares the embedded runtime;
  - scoped VMs: creating one inside a `Scope` guarantees the VM is stopped (killed if stopping fails) and removed when the scope closes, because microsandbox stores raw secret values in the sandbox's config on the host;
  - a create spec that takes an image reference, bind mounts (read-only or writable), environment variables, at most one gateway secret bound to one host, and a network policy that is deny-all unless hosts are allowed;
  - `exec` with buffered, capped output and a timeout, and `execStream` as an Effect `Stream` of stdout, stderr and exit events, interruptible by killing the process;
  - output export: stop the guest's processes, then copy a guest folder (or one file) into a new host folder through the SDK's guest file reads. Only plain files and folders pass; symlinks, special files, unsafe names and anything over the count, size or depth limits fail the whole export;
  - in-VM git helpers for the hand-off: clone a read-only `/source` into `/work` at a given commit, commit everything in `/work` under a fixed identity with hooks off, and write a single-ref `git bundle` inside the VM that leaves through the file export. The clone is optional, so a stage that only writes a folder can boot without `/source`.
- Add a fake `Sandbox` Layer for tests in other packages, and an opt-in smoke test that boots a real microVM. The smoke test is skipped unless an environment variable turns it on, so `pnpm check` never needs KVM or the network.

Not in this change: the agent and check OCI images, the host-side fetch of the bundle into `refs/loopfab/candidates/<run>`, decoding the agent's submission envelope from the exported folder, the check runner, and anything Codex-specific.

## Capabilities

### New Capabilities

- `sandbox/microvm`: booting and tearing down a microVM with mounts, one host-bound secret and a deny-by-default network policy, and running buffered or streamed commands inside it.
- `sandbox/output`: getting results out of a VM: stop its processes, then copy a folder or one file into a new host location, accepting only plain files and folders within limits.
- `sandbox/workspace`: the in-VM git steps of the hand-off: clone the read-only source into the working copy, commit the working copy, and export it as a single-ref bundle through `sandbox/output`.

### Modified Capabilities

None. There are no existing specs.

## Impact

- New package `packages/sandbox`; new root `catalog` entries in `pnpm-workspace.yaml`.
- AGENTS.md: the zod line, as part of the deps commit.
- Root `tsconfig.base.json` gains the `@effect/language-service` plugin.
- Downstream (later changes): `agent-codex`, the build station's check step and `apps/cli` consume `@loopfab/sandbox`; none exist yet.
- Host requirement for real runs (not for `pnpm check`): KVM on Linux or Apple Silicon on macOS, glibc 2.28 or newer.
