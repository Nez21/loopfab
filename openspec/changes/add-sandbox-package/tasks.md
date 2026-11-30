# Tasks

## 1. Dependencies (own commit, `chore(deps)`, needs approval)

- [x] 1.1 Add `effect 4.1.5`, `@effect/vitest 4.1.5`, `@effect/language-service 0.87.5` and `microsandbox 0.7.16` to the `pnpm-workspace.yaml` catalog, with no `supportedArchitectures` override. Verify `pnpm install` succeeds with no `minimumReleaseAge` override and the lockfile lists the `@superradcompany/microsandbox-*` platform packages.
- [x] 1.2 Register `@effect/language-service` under `compilerOptions.plugins` in `tsconfig.base.json` and verify `pnpm check` still passes on the empty workspace.
- [x] 1.3 Change the AGENTS.md "Validate external input with strict zod schemas" line to strict Effect Schema (`onExcessProperty: "error"`) and verify `pnpm fmt` leaves it unchanged.

## 2. Package scaffold

- [x] 2.1 Create `packages/sandbox` (`@loopfab/sandbox`, `private`, `type:lib` tag, exports `.` → `src/index.ts` and `./testing` → `src/testing.ts`, `imports` `#/*`, `typecheck` and `test` scripts, `tsconfig.json`, `AGENTS.md` stating purpose and "depends on no loopfab package; only `src/microsandbox.ts` imports `microsandbox`"). Verify `pnpm nx typecheck @loopfab/sandbox` and `pnpm exec knip` pass.
- [x] 2.2 Read the installed `microsandbox@0.7.16` `.d.ts` and record in `src/core.ts` a header-free `SdkPort` interface (filled from the real module in `src/microsandbox.ts`) (create with image/mounts/env/network/secret, stop, kill, remove, stream exec with stdin and kill, runtime setup) whose method names match the real API. Verify it typechecks against the real module with a `satisfies`-style adapter function.

## 3. Spec, errors and preflight

- [x] 3.1 Write `src/errors.ts` with the tagged errors from the design (`HostUnsupported`, `InvalidSpec`, `CreateFailed`, `CommandTimeout`, `RuntimeFailure`, `WorkspaceError`). Verify each one's `_tag` and fields with a unit test.
- [x] 3.2 Write `src/spec.ts`: `SandboxSpec` (label, image ref, `allowUnpinned`, mounts, env, allowed hosts, optional secret as `Redacted`) as a strict schema, plus the post-decode checks (absolute existing host paths, secret host in allowed hosts, digest required). Verify with tests for every rejection scenario in `specs/sandbox/microvm/spec.md` ("Digest-pinned image", "Tag-only image", "Relative or missing host path", "Secret host not allowed by the network policy", "Secret value never logged"), plus a test that an unknown field is rejected.
- [x] 3.3 Write `src/preflight.ts` with injected platform/arch/`/dev/kvm` access and runtime setup. Verify the "Linux host without KVM", "Unsupported platform" and "Supported host" scenarios in unit tests.
- [x] 3.4 Write the name generator (`<label>-<8 base32>`). Verify the "Two creates with the same label" scenario and that bad labels are `InvalidSpec`.

## 4. Live layer and VM lifetime

- [x] 4.1 Write `src/sandbox.ts` (the `Sandbox` service, `Vm`, `Command`, `ExecResult`, `ExecEvent`) and `src/microsandbox.ts`'s `create` with `Effect.acquireRelease`: build image, mounts, env, default-deny network (DNS only when hosts are allowed) and `Secret.env`, then release as stop → kill on timeout or failure → remove, logging release errors. Verify the "Scope ends normally", "Scope fails or is interrupted" and "Stop hangs" scenarios, plus a release error not masking the result, against a fake `SdkPort`.
- [x] 4.2 Implement `exec` on top of streamed exec with per-stream byte caps, `truncated`, non-zero exit as a result and `CommandTimeout` with partial output. Verify the "Non-zero exit", "Output over the cap" and "Timeout" scenarios against the fake `SdkPort`.
- [x] 4.3 Implement `execStream` and `execStreamWithStdin` as Effect Streams with kill-on-interrupt. Verify the "Ordered events", "Consumer stops early" and "Stream input" scenarios against the fake `SdkPort`.
- [x] 4.4 Map every SDK throw to `CreateFailed` or `RuntimeFailure` naming the VM. Verify the "Runtime error during exec" scenario and that a thrown SDK error in each method surfaces as the typed error, not a defect.
- [x] 4.5 Export the live Layer (`SandboxLive`) from `src/index.ts` and document its use (preflight once, `Effect.scoped` around `create`) in the package `AGENTS.md`. Verify `pnpm nx typecheck @loopfab/sandbox` passes.

## 5. Fake layer

- [x] 5.1 Write `src/testing.ts`: `SandboxFake` with scripted responses keyed by argv prefix, recorded calls, and recorded create/release order. Verify a test that uses only `@loopfab/sandbox/testing` can create a VM, run a scripted command and observe the release.

## 6. Workspace helpers

- [x] 6.1 Write `cloneWorkspace(vm, base)` in `src/workspace.ts` with the hooks-off git flags, `--no-checkout --no-local`, detached checkout and `origin` removal. Verify against the fake: the exact argv, "Clone at the base commit", "Hooks never run" (flags present on every git call), and "Commit not in the source" (which removes `/work` and returns `WorkspaceError` with step `clone`).
- [x] 6.2 Write `commitWorkspace(vm, base, identity)` using `add -A`, `write-tree`, tree comparison and `commit-tree -p <base>` with fixed author/committer env. Verify "Agent edited files", "Nothing changed", "Agent moved HEAD" and "Git fails during commit" against the fake.
- [x] 6.3 Rework `exportBundle(vm, { base, commit, ref, hostPath })` to run `update-ref` and `git bundle create /tmp/loopfab/<file> <ref> ^<base>` inside the VM, then copy it out with `exportFile` (task 7.4). Drop the `/out` mount check. Verify "Bundle written" (with real git through the host-mapped `Vm`) and "Host path already exists".

## 7. Output export

- [x] 7.1 Add guest file reads to the internal `SdkPort` and to `Vm`: `listDirectory(path)` returning `{ name, kind: "file" | "directory" | "symlink" | "other", size }` and `readFile(path)` as a `Stream` of bytes, filled from `sandbox.fs().list` and `readStream` in `src/microsandbox.ts`, with SDK throws mapped to `RuntimeFailure`. Extend the fake `SdkPort`, the host-mapped test `Vm` (using `lstat`) and `SandboxFake`. Verify against the fake `SdkPort` and that `microsandbox.ts` typechecks against the real module.
- [x] 7.2 Add `ExportRejected { vm, path, reason }` to `src/errors.ts`. Verify its `_tag` and fields in the errors test.
- [x] 7.3 Write `stopGuestProcesses(vm)` in `src/output.ts` (`kill -KILL -1`, then `true`). Verify the argv and that a failing follow-up command becomes `RuntimeFailure`, against the fake.
- [x] 7.4 Write `exportFolder` and `exportFile` in `src/output.ts`: target must not exist, temp sibling plus rename, plain files and folders only, name and case-collision checks, default limits that callers can only lower, byte counting while reading. Verify "Folder copied", "Target already exists", "Guest folder missing", "Symlink in the output", "Case collision", "Output too large", "Too many files" and "File copied" with the host-mapped `Vm`, plus a FIFO rejected as `special`, a file that grows past its listed size, a too-deep tree, and the temp folder removed after every failure.
- [x] 7.5 Export the new functions, constants and types from `src/index.ts`. Verify knip and typecheck pass.

## 8. Real-VM smoke test and docs

- [x] 8.1 Update `src/__tests__/smoke.test.ts`: keep the existing cases; replace the `/out`-based bundle check with clone → commit → `exportBundle` to a host path checked with `git bundle verify`; add "Background writer is stopped" (VM still answers afterwards), a folder export from `/artifacts`, and a folder export that fails on a planted symlink. Verify it passes on this host with KVM, both offline and with `LOOPFAB_SANDBOX_SMOKE_NET`, and that `pnpm nx test @loopfab/sandbox` still skips it by default.
- [x] 8.2 Update `packages/sandbox/AGENTS.md`: no writable mounts for agent VMs, the two output shapes, and how to export. Verify the documented smoke command runs as written.

## 9. Integration

- [x] 9.1 Run `pnpm check` and verify it passes with the smoke test skipped.
- [x] 9.2 Run `openspec validate add-sandbox-package --strict` and verify it passes.

## Workflow follow-up

- Archive the change once it's reviewed and merged, which creates `openspec/specs/sandbox/`.
