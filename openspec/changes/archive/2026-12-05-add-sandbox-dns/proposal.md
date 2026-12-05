# Proposal

## Why

The M1 spike ran one real Codex turn inside a microVM. The model gateway, `router.ai.enosta.cloud`, sits on a Tailscale network. Only Tailscale's resolver (`100.100.100.100`) knows the name, and it answers with private 10.x addresses. With the sandbox's default DNS the guest gets `ENOTFOUND`. With the nameserver set and microsandbox's DNS rebinding protection off, the call works, and the existing allow rule for the gateway name is the only rule needed. `SandboxSpec` can set neither, so no stage can reach this gateway.

## What Changes

- `SandboxSpec` gains an optional `dns` field: `nameservers` (one to three IP addresses) and `rebindProtection` (default `true`).
- `dns` is only valid when the VM allows at least one host. A spec with `dns` and no allowed hosts fails as an invalid spec before anything boots.
- The live service passes the settings to microsandbox's DNS builder. `SandboxFake` validates the field and otherwise ignores it.
- The smoke test gains an optional `LOOPFAB_SANDBOX_SMOKE_DNS` nameserver, plus `LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE=1` to turn rebinding protection off. With them set, the existing network checks run against a private host, and a new check asserts that a name outside the allow list still does not resolve.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sandbox/microvm`: new requirement "Guest DNS resolver is configurable". "Network is denied by default" is unchanged, and the new requirement states it still holds with custom DNS.

## Impact

- `packages/sandbox/src/spec.ts`: new optional field, one cross-field check, `ResolvedSpec.dns`.
- `packages/sandbox/src/core.ts`: `SdkVmConfig.dns`, filled by `toSdkConfig`.
- `packages/sandbox/src/microsandbox.ts`: calls `network.dns(...)` when set.
- `packages/sandbox/src/__tests__/`: cases in `spec.test.ts`, `core.test.ts` and `smoke.test.ts`.
- `packages/sandbox/AGENTS.md`: documents the field and the smoke variables.
- No dependency changes. No caller sets `dns` yet, so nothing breaks.
