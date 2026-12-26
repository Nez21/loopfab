# @loopfab/sandbox

Boots [microsandbox](https://github.com/superradcompany/microsandbox) microVMs for loopfab's untrusted steps, moves code in through a read-only git source, and copies results out after the agent has stopped.

- Depends on no loopfab package. Only `src/microsandbox.ts` imports `microsandbox`; everything else talks to the internal `SdkPort` in `src/core.ts`.
- Plain library, not a port: there is one sandbox, and apps provide `SandboxLive` directly.

## Use

```ts
const program = Effect.gen(function* () {
  const sandbox = yield* Sandbox
  yield* sandbox.preflight // once per process: KVM, platform, runtime download
  yield* Effect.scoped(
    Effect.gen(function* () {
      const vm = yield* sandbox.create(spec) // stopped, killed if stuck, and removed when the scope closes
      yield* cloneWorkspace(vm, base) // skip for stages that don't need the repo
      // … run the agent with vm.exec / vm.execStream …
      yield* stopGuestProcesses(vm) // nothing may change the output while it is read
      // A commit (build):
      const result = yield* commitWorkspace(vm, base, message, identity)
      if (result._tag === 'Committed') {
        yield* exportBundle(vm, { base, commit: result.commit, ref, hostPath })
      }
      // A folder (review findings, research notes, JUnit reports):
      yield* exportFolder(vm, { guestDirectory: '/artifacts', hostDirectory })
    }),
  )
}).pipe(Effect.provide(SandboxLive))
```

- Images must be pinned by digest unless the spec sets `allowUnpinned`.
- Mounts are read-only unless `writable`. `cloneWorkspace` needs a read-only mount at `/source`. Don't give agent VMs writable mounts: results leave through `exportFolder`/`exportFile`, which read the guest's disk after `stopGuestProcesses`. No mount may cover, contain or sit inside `/tmp/loopfab` (`BUNDLE_DIRECTORY`), where `exportBundle` writes the bundle.
- `commitWorkspace` and `exportBundle` never read `/work/.git`, which the agent controls: a filter there would run after the agent has stopped, and an exclude list would hide files. They use a new Git folder in `/tmp/loopfab` that borrows the objects of `/source`, so call `exportBundle` after `commitWorkspace` in the same VM. Each of their commands ends after 10 minutes.
- Exports write to a host path that must not exist yet, build it in a temp sibling and rename it into place, so it is complete or absent. They accept plain files and folders only (symlinks, FIFOs, devices, control characters and case-only name clashes are `ExportRejected`), within 1,000 entries, 10 MiB per file, 50 MiB total and depth 16; callers can only lower these. `exportBundle` copies the bundle with its own 512 MiB file limit.
- Egress is denied unless `allow` lists a host and port. Names outside the list don't resolve, and TLS on allowed ports is intercepted by the microsandbox CA, which the guest trusts. A TCP connect in the guest succeeds even to a denied host, so test reachability with real requests.
- `dns` sets the upstream nameservers (one to three IP addresses) used to resolve allowed names, for a host only a private resolver knows, such as a gateway on Tailscale (`100.100.100.100`). It needs at least one allowed host. `rebindProtection` stays on unless set to `false`; turning it off lets allowed names resolve to private addresses, so do it only for a gateway you trust. It never opens other names, and private addresses stay unreachable by IP.
- A `secret` reaches the guest only as a placeholder (`$MSB_<ENV>`); the proxy substitutes the real value on requests to its host, only in the header fields named in `secret.headers` (at least one). In any other header the placeholder arrives as it is. The value is `Redacted` and scrubbed from error messages.

## Tests

`pnpm nx test @loopfab/sandbox` runs the unit tests against a fake SDK and real host git. Tests that use the service should import `makeSandboxFake` from `@loopfab/sandbox/testing`.

The smoke test boots real VMs and is skipped unless enabled. It needs `/dev/kvm` (Linux) or Apple Silicon, downloads the microsandbox runtime on first run and pulls the image:

```sh
LOOPFAB_SANDBOX_SMOKE=1 \
LOOPFAB_SANDBOX_SMOKE_IMAGE=alpine/git@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7 \
pnpm exec vitest run smoke
```

Add `LOOPFAB_SANDBOX_SMOKE_NET=github.com` (any HTTPS host except example.com) to also check the allow list, that the guest sees only the secret placeholder and that the real value is in no file on the VM's root filesystem, and that TLS to the allowed host chains to the microsandbox CA. An empty value means offline.

With networking on, also set `LOOPFAB_SANDBOX_SMOKE_ECHO_URL` to an HTTPS endpoint that echoes request headers to bind the secret to that host and check that the proxy substitutes the real value in `Authorization` and in no other header. This sends the fixed fake test value to that service:

```sh
LOOPFAB_SANDBOX_SMOKE=1 \
LOOPFAB_SANDBOX_SMOKE_IMAGE=alpine/git@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7 \
LOOPFAB_SANDBOX_SMOKE_NET=github.com \
LOOPFAB_SANDBOX_SMOKE_ECHO_URL=https://postman-echo.com/headers \
pnpm exec vitest run smoke
```

For a host behind a private resolver, add `LOOPFAB_SANDBOX_SMOKE_DNS` (a nameserver IP), plus `LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE=1` if the host resolves to a private address. Both need `LOOPFAB_SANDBOX_SMOKE_NET`:

```sh
LOOPFAB_SANDBOX_SMOKE=1 \
LOOPFAB_SANDBOX_SMOKE_IMAGE=alpine/git@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7 \
LOOPFAB_SANDBOX_SMOKE_NET=gateway.tailnet.example \
LOOPFAB_SANDBOX_SMOKE_DNS=100.100.100.100 \
LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE=1 \
pnpm exec vitest run smoke
```

The image needs `git`, `sh`, `wget`, `getent`, `pgrep`, `find` and `grep`.
