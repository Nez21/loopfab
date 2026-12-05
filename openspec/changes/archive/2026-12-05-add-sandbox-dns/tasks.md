# Tasks

## 1. Spec field

- [x] 1.1 Add `dns` to `SandboxSpec` in `src/spec.ts`: `nameservers` as one to three strings that `isIP` accepts, `rebindProtection` as an optional boolean. Add `dns: { nameservers; rebindProtection } | undefined` to `ResolvedSpec`, defaulting `rebindProtection` to `true`. Verify in `spec.test.ts`: IPv4 and IPv6 accepted, `dns.example`, `1.1.1.1:53`, an empty list and four entries rejected, and the default applied.
- [x] 1.2 In `checkRules`, reject `dns` when `allow` is empty, with an `InvalidSpec` saying DNS settings need an allowed host. Verify with the "DNS settings without network" scenario in `spec.test.ts`, and in `testing.test.ts` that `SandboxFake` rejects it too.

## 2. Live wiring

- [x] 2.1 Add `dns` to `SdkVmConfig` and fill it in `toSdkConfig`. Verify in `core.test.ts` that the recorded SDK config carries the nameservers and the flag, and `undefined` when unset.
- [x] 2.2 In `microsandbox.ts`, call `network.dns(b => b.nameservers([...]).rebindProtection(flag))` when `dns` is set. Verify with `pnpm nx typecheck @loopfab/sandbox`.

## 3. Smoke test

- [x] 3.1 Add `LOOPFAB_SANDBOX_SMOKE_DNS` and `LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE` to `smoke.test.ts`. They need `LOOPFAB_SANDBOX_SMOKE_NET` and fail fast without it, like the echo variable. When set, pass them as `dns`.
- [x] 3.2 Whenever networking is on, assert `getent hosts example.com` exits non-zero (already asserted in every mode), and count wget exit 8 (the server answered with an error status) as reached, since a gateway root may answer 401 or 404. Verify with `LOOPFAB_SANDBOX_SMOKE_NET=github.com` and with `LOOPFAB_SANDBOX_SMOKE_NET=router.ai.enosta.cloud LOOPFAB_SANDBOX_SMOKE_DNS=100.100.100.100 LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE=1`.
- [x] 3.3 Document the `dns` field, what turning rebinding protection off means, and the two smoke variables in `packages/sandbox/AGENTS.md`. Verify `pnpm fmt:check` passes.

## 4. Integration

- [x] 4.1 Run `pnpm check`, the offline smoke run, both networked runs from 3.2, and `openspec validate add-sandbox-dns --strict`. Verify all exit 0.

## Workflow follow-up

- Run the OpenSpec verify steps for this change before archiving it.
- Archive the change with `openspec archive add-sandbox-dns --yes`.
