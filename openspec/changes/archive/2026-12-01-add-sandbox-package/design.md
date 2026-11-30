# Design

## Context

The repo has only the M0 scaffold: no packages, no runtime dependencies, an empty `openspec/specs/`. This is the first package and the first use of Effect, so it sets the patterns later packages copy (service shape, errors, Layers, tests).

Facts this design depends on:

- `microsandbox@0.7.16` is the newest release older than the repo's 7-day `minimumReleaseAge` (0.8.x shipped 2026-11-23 to 26). It has no install scripts. Its native addon comes from per-platform optional packages (`@superradcompany/microsandbox-linux-x64-gnu`, `-linux-arm64-gnu`, `-darwin-arm64`, plus Windows ones we don't support). It depends on `@microsandbox/types@0.7.16`.
- Its TS API is promise-based and builder-style: `Sandbox.builder(name).image().volume(guestPath, m => m.bind(hostPath).readonly()).create()`, `exec`/`execWith(cmd, b => b.args().cwd().env().timeout())`, `execStream`/`execStreamWith` returning an async-iterable handle of `stdout`/`stderr`/`exited` events with kill and stdin, `stop()`, `kill()`, `Sandbox.remove(name)`, `NetworkPolicy.builder().defaultDeny().egress(...)`, `Secret.env(name, { value, allow: [host] })`.
- `effect@4.1.5` (2026-11-20) uses `Context.Service` classes, `Layer.effect`, `Effect.acquireRelease` and `Stream`. `@effect/vitest@4.1.5` supports Vitest 5. `@effect/language-service@0.87.5`.

## Goals / Non-Goals

**Goals:**

- Every microsandbox call lives in one file, so an SDK break is a one-file fix.
- Callers can't leak a VM: the only way to get one is inside a `Scope`.
- Other packages test against a fake `Sandbox` Layer without KVM.
- No agent VM needs a writable host mount: every result, commit or folder, leaves through a host-side copy that the host validates.

**Non-Goals:**

- Snapshots, detached or reattached VMs, cloud microsandbox, Windows.
- Host-side git (fetching the bundle). That belongs to the engine, where the trusted `.git` lives.
- Choosing images or allowed hosts. Callers pass those in.

## Decisions

### Package layout

```
packages/sandbox/
├─ AGENTS.md
├─ package.json          @loopfab/sandbox, type:lib, exports "." and "./testing"
├─ src/
│  ├─ index.ts           public API
│  ├─ spec.ts            SandboxSpec, Mount, AllowedHost, secret binding (Effect Schema) + post-decode checks
│  ├─ errors.ts          tagged errors
│  ├─ preflight.ts       host checks + runtime readiness, against an injected probe
│  ├─ name.ts            <label>-<8 base32> VM names
│  ├─ policy.ts          deny-all egress policy and TLS-intercepted ports, as plain data
│  ├─ sandbox.ts         Sandbox service tag, Vm interface, ExecResult, ExecEvent
│  ├─ core.ts            makeSandbox(SdkPort): lifetime, exec, streams, capping, error mapping
│  ├─ microsandbox.ts    fills SdkPort from the real SDK: the only file that imports "microsandbox"
│  ├─ output.ts          stopGuestProcesses, exportFolder, exportFile, written against Vm only
│  ├─ workspace.ts       clone / commit / bundle export, written against Vm only
│  ├─ testing.ts         fake Layer (scripted exec, recorded calls)
│  └─ __tests__/
└─ tsconfig.json
```

`./testing` is a separate export so production code can't import the fake by accident and knip sees it as an entry.

### Service shape: a factory service that returns scoped VMs

```ts
class Sandbox extends Context.Service<Sandbox, {
  readonly preflight: Effect<HostInfo, HostUnsupported>
  readonly create: (spec: SandboxSpec) => Effect<Vm, InvalidSpec | CreateFailed, Scope>
}>()("@loopfab/sandbox/Sandbox") {}

interface Vm {
  readonly name: string
  readonly exec: (cmd: Command) => Effect<ExecResult, CommandTimeout | RuntimeFailure>
  readonly execStream: (cmd: Command) => Stream<ExecEvent, RuntimeFailure>
  readonly execStreamWithStdin: (cmd: Command) => Effect<{ events: Stream<…>; stdin: Sink<Uint8Array> }, RuntimeFailure, Scope>
}
```

`create` requires `Scope` and uses `Effect.acquireRelease`. Release is `stop` with a timeout, then `kill` if that fails or times out, then `Sandbox.remove(name)`. Release errors are logged and swallowed: a failed cleanup must not hide the real result, and the leftover is traceable by name (see below).

Alternatives: one VM per Layer (a `Vm` service built by `Layer.scoped`). Rejected because build needs two VMs at once with different lifetimes (the agent VM for the whole attempt, a fresh check VM per check), which is awkward with service tags and trivial with a factory.

### `Vm` is a plain interface, not a class wrapping the SDK object

`workspace.ts` and the fake both work in terms of `Vm`. Workspace helpers are functions `(vm: Vm, …) => Effect`, so they're tested against the fake with scripted git exit codes, and once against a real VM in the smoke test.

### Spec validated with Effect Schema before anything boots

`SandboxSpec` is a strict schema (`onExcessProperty: "error"`) decoded at the top of `create`. The checks that need the host filesystem (absolute path, existing directory) run after decoding and before the SDK is touched. Cross-field rules (the secret host must be an allowed host; no secret env name that clashes with `env`) are in the same step. A failure is `InvalidSpec` with the decode issue as the message.

The secret value is a `Redacted<string>` from the start, so it prints as `<redacted>` in errors, logs and spans. It is unwrapped only in `microsandbox.ts` when building `Secret.env`.

### Image pinning

Refs must match `@sha256:[0-9a-f]{64}$`. `allowUnpinned: true` exists for local experiments and the smoke test's fallback; nothing in loopfab's own flows sets it.

### Names

`<label>-<8 random base32 chars>`, where `label` is caller-supplied (`[a-z0-9-]{1,32}`), e.g. `build-r12-k3f9q2ab`. Random beats a counter because concurrent CLI processes share one microsandbox state directory.

### Output capping

`exec` uses `execStream` internally and accumulates into a bounded buffer per stream (`maxOutputBytes`, default 1 MiB). It keeps the head and sets `truncated`. The SDK's own buffered `exec` would hold unbounded output in memory. Timeout is `Effect.timeout` around the stream plus a kill of the process handle; the partial output goes in `CommandTimeout`.

### Streaming and interruption

`execStream` is `Stream.acquireRelease`-style: acquire the SDK handle, read it with `Stream.fromAsyncIterable`, release kills the process if no `exited` event was seen. Interrupting the consumer closes the stream's scope, which triggers the kill. Events are decoded into a small tagged union (`Stdout { data: Uint8Array }`, `Stderr`, `Exit { code }`) so no SDK type escapes `microsandbox.ts`.

### Preflight

Pure checks first, then the runtime: `process.platform`/`process.arch` must be `linux` (x64 or arm64) or `darwin` arm64; on Linux, `fs.access("/dev/kvm", R_OK | W_OK)`. Only then does it call the SDK's runtime setup (`ensureRuntime()`). `create` does not re-run preflight; the CLI calls it once at startup. A `HostInfo` result records platform and runtime version for the run report.

### Workspace helpers run git inside the VM with hooks off

All git calls use `git -c core.hooksPath=/dev/null -c commit.gpgSign=false -c core.fsmonitor=false` and an explicit `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, so neither repo nor image config can turn hooks or signing back on.

- **clone:** `git clone --no-checkout --no-local /source /work`, then `git -C /work checkout --detach <base>`, then `git remote remove origin`. `--no-local` forces object copying so nothing in `/work/.git` hardlinks or points back at `/source`. If the base commit is missing, `rm -rf /work` before failing.
- **commit:** `git add -A`, `git write-tree`, compare to `<base>^{tree}` for "no changes", then `git commit-tree <tree> -p <base>` with `GIT_AUTHOR_*` and `GIT_COMMITTER_*` (name, email, date) from the caller. Using `write-tree` + `commit-tree` instead of `git commit` ignores wherever HEAD points now, so an agent that moved HEAD or made its own commits can't change the parent.
- **export:** `git update-ref <ref> <commit>` in `/work`, then `git bundle create /tmp/loopfab/<file> <ref> ^<base>`, then `exportFile` to the caller's host path (limit: 512 MiB, enough for a bundle of new objects only). `/tmp/loopfab` is inside the VM's own disk, not a mount, so the bundle is never visible on the host until the copy validates it.

The clone helper needs the `Vm` to remember its mounts (it checks `/source` is mounted read-only), so `create` returns a `Vm` that carries them.

### Output leaves through guest file reads, not mounts

`/out` as a writable mount let the agent write straight onto the host while it ran: partial files, symlinks and unbounded sizes all landed before anything checked them. The SDK already reads the guest's disk through its agent (`sandbox.fs().list`, `stat`, `readStream`), so results come out that way instead:

1. **Stop guest processes.** `stopGuestProcesses(vm)` runs `kill -KILL -1` from a one-off shell, which signals everything except PID 1 and the shell itself, then runs `true` to prove the VM still answers. Without this a background process could keep changing the folder during the walk. Whether PID 1 is microsandbox's guest agent (so it survives) is checked in the smoke test; if it isn't, agents get started under one process group that the engine kills instead.
2. **Walk on the host side.** `exportFolder(vm, { guestDirectory, hostDirectory, limits })` lists one folder at a time from the host. `file` and `directory` entries pass; `symlink` and `other` fail the export (see below). Names are checked per segment, and case-insensitive collisions are rejected so macOS and Linux get the same copy. Count, depth and listed sizes are checked before any bytes are read.
3. **Copy into a fresh folder.** The target must not exist. Files are written to `<hostDirectory>.tmp-<random>/` with `flag: "wx"`, streamed from `readStream` with a running byte count that stops at the limit even if the file grew after listing. Only on success is the temp folder renamed to `hostDirectory`; on any failure it is removed. Modes, owners and timestamps are dropped.

`exportFile` is the same thing for one file, and the bundle path uses it.

**Fail, don't skip.** A symlink or special file fails the whole export with `ExportRejected { reason: "symlink" | "special" }` naming the path. The host never follows anything either way, because it only creates entries it named itself inside a folder it just made. So this rule is about the agent's output being honest: silently dropping a file the agent meant to submit would hide a mistake.

**Default limits:** 1,000 entries (files and folders, so empty folders count), 10 MiB per file, 50 MiB total, depth 16. Callers can only lower them.

The repo clone is optional per stage. Code review clones at the commit under review and throws `/work` away. Doc research boots with no `/source` mount at all. Both export a folder such as `/artifacts`, which is an ordinary folder on the VM's disk.

### Errors

`Data.TaggedError` for each (they are never serialized, so a schema buys nothing): `HostUnsupported { reason }`, `InvalidSpec { message }`, `CreateFailed { vm, message }`, `CommandTimeout { vm, cmd, stdout, stderr }`, `RuntimeFailure { vm, message }`, `WorkspaceError { vm, step: "clone" | "commit" | "export", exitCode, stderr }`, `ExportRejected { vm, path, reason }` where `reason` is `"missing" | "target-exists" | "symlink" | "special" | "bad-name" | "too-many-files" | "file-too-large" | "too-large" | "too-deep"`. `ExportRejected` is the agent's output being unacceptable, which the engine reports differently from git or the runtime failing. Anything the SDK throws is mapped in `microsandbox.ts`. Unexpected SDK throws become `RuntimeFailure`, never defects, because a VM dying is an expected outcome for loopfab (`agent-error`).

### Tests

- **Unit (always run):** spec decoding and cross-field rules, preflight with injected `platform`/`access`, name generation, output capping, workspace helpers against the fake (asserted git argv, "no changes", errors naming the step, cleanup on failed clone), scope release order (stop → kill on timeout → remove) against a fake `SdkPort` passed to `core.ts`. Workspace helpers also run against real git on the host through a `Vm` that maps guest paths to a temp folder; the same helper answers `listDirectory`/`readFile` from the host disk (using `lstat`), so every output scenario (symlink, FIFO, case collision, limits, a file growing during the read, temp folder cleaned up on failure) runs without KVM.
- **Smoke (opt-in):** `LOOPFAB_SANDBOX_SMOKE=1` plus `LOOPFAB_SANDBOX_SMOKE_IMAGE` (a digest-pinned image with git). Uses `describe.skipIf`. Covers: read-only `/source` refuses writes, writable mount reaches the host, deny-all network, ordered stream events, interrupt kills the process, a background writer stopped by `stopGuestProcesses` with the VM still answering, a folder export that copies files and one that fails on a planted symlink (proving `list` reports symlinks rather than following them), the full clone → commit → bundle round trip checked with host `git bundle verify`, and that the VM is gone from the runtime's list after the scope closes. The secret and allowed-host scenarios need a reachable host, so they run only when `LOOPFAB_SANDBOX_SMOKE_NET=1`, and the assertion that the real value never appears in the VM is done by searching env and `/proc/*/environ`.

To make the VM logic testable without KVM, `core.ts` takes a narrow internal `SdkPort` (create, stop, kill, remove, stream exec, list a guest folder, stream a guest file) that the live layer fills from the real module and unit tests fill with a fake. This is an internal seam, not a loopfab port.

### Dependencies (deps commit, needs approval)

Root `pnpm-workspace.yaml` catalog: `effect: 4.1.5`, `@effect/vitest: 4.1.5`, `@effect/language-service: 0.87.5`, `microsandbox: 0.7.16`. No `supportedArchitectures`: the lockfile records every optional platform package anyway, and explicit lists replace pnpm's host-native defaults, which would skip native bindings such as oxlint's on hosts outside the lists. No `onlyBuiltDependencies` entry is needed. The language service goes into `tsconfig.base.json` `plugins`. AGENTS.md: the zod line becomes "Decode external input with strict Effect Schema (`onExcessProperty: \"error\"`) at the boundary."

`@effect/vitest` is new compared with the blueprint's list. It gives `it.effect` and scoped tests, which every Effect package will want. It can be dropped in favour of `Effect.runPromise` inside plain `it`.

## Risks / Trade-offs

- [The 0.7.16 TS API differs in detail from the docs I read] → Task 2.1 checks each call against the installed `.d.ts` before writing the live layer. Only `microsandbox.ts` changes.
- [0.8.x has fixes we want, or 0.7 has a blocking bug] → Bump in its own deps change once 0.8.x clears the 7-day window. The internal `SdkPort` keeps the diff in one file.
- [`ensureRuntime()` downloads binaries on first use] → Allowed: it runs on the host, which isn't sandboxed. Preflight reports it in `HostInfo`, and CI can cache the state directory later (M9).
- [Release fails and leaves a VM with a stored secret] → Names carry the run label, so a later `loopfab doctor` can find and remove leftovers. Out of scope here, noted for M3.
- [Read-only mount enforcement is microsandbox's, not ours] → The smoke test asserts it, so a regression fails loudly when someone runs it.
- [Smoke test is opt-in, so it can rot] → Accepted for M1. M9 runs it in CI on a KVM runner.
- [`fs().list` follows symlinks and reports the target's kind] → Checked on a real VM: microsandbox 0.7.16 reports a symlink as `symlink`, and the smoke test keeps asserting the rejection so an SDK upgrade that changes this fails loudly. Fallback if it ever does: walk with `find -P <dir> -printf` in the guest and treat the answer as untrusted input.
- [`kill -KILL -1` kills microsandbox's guest agent] → Checked on a real VM: the agent survives, a background writer stops, and later commands run. Fallback if that changes: start agent commands with `setsid` and kill that process group.
- [Reading files through the guest agent is slower than a mount] → Fine at the default limits (50 MiB). Large outputs are a sign something went wrong anyway.
- [`git clone --no-local` of a large repo is slow] → Fine for M1 fixture repos. Revisit with snapshots (Later).

## Open Questions

- Whether the build stage's submission folder and its commit should share one `exportFolder` call (bundle placed inside the folder) or stay two exports. Two exports for now; the station decides in M1.

- Which public digest-pinned image with git to suggest for the smoke test (`alpine/git` or `node:24-slim` plus git). It only affects the AGENTS.md note, not the code.
- Whether `ensureRuntime()` needs network the first time. Preflight's error text can name it once we see it.

## Findings from the real-VM smoke test

These were found against microsandbox 0.7.16 on this host and changed the implementation:

- **TCP connects always succeed in the guest.** The proxy accepts the connection, then filters. A denied plain-HTTP request gets a `403` with `{"code":"network_policy_denied"}`; a denied TLS handshake is reset. Probes must make real requests.
- **Domain rules need TLS interception on the port.** Without it the proxy can't read the name and drops HTTPS to an allowed host after the ClientHello. `create` therefore always sets `tls.interceptedPorts` to the allowed ports. A secret also turns interception on, which is why it worked with one. The guest's CA bundle gets the microsandbox CA (`/usr/local/share/ca-certificates/microsandbox-ca.crt`), and OpenSSL-based clients (curl, git, busybox wget) trust it. Whether Codex's TLS stack trusts it is still the open spike from the blueprint.
- **No DNS rule.** microsandbox's resolver only answers for allowed names. An explicit rule for port 53 to the host group made every name resolve, which leaks lookups, so it was removed.
- **Stdout and stderr order is not kept between the two streams.** They reach the host over separate pipes; the streamed-exec requirement now promises order within each stream and an exit event last.
