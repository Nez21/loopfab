# Design

## Context

Facts from the M1 spike (codex-cli 0.172.0, microsandbox 0.7.16):

- microsandbox answers guest DNS itself (the guest sees `nameserver 172.16.0.5`) and forwards allowed names upstream. Names outside the allow list get `ENOTFOUND`.
- `network.dns(b => b.nameservers([...]).rebindProtection(bool).queryTimeoutMs(n))` sets the upstream resolvers and whether answers pointing at private addresses are dropped.
- The gateway resolves only through Tailscale's `100.100.100.100`, to 10.x addresses. With that nameserver alone the guest still gets `ENOTFOUND`, because rebinding protection drops the private answers. With protection off, `fetch` to the gateway returns HTTP 401 without a key, and a real Codex turn works.
- With `nameservers: ['100.100.100.100']`, rebinding protection off and only the gateway allowed: `example.com` and `tailscale.com` don't resolve, `https://10.0.10.6/` (one of the gateway's own addresses, reached by IP) is refused, and TCP to `100.100.100.100:443` gets no data. The allow list still decides what the guest can reach.

## Goals / Non-Goals

**Goals:**

- Let a caller reach an allowed host that only a specific resolver knows, including one that resolves to private addresses.
- Keep "deny by default" true when DNS is customised.

**Non-Goals:**

- Per-host resolvers or split DNS inside the sandbox. One resolver list applies to all allowed names.
- Allowing private destinations by IP or CIDR. Hosts stay names.
- Setting the query timeout. microsandbox's default is used.
- Deciding when the CLI turns protection off. That belongs to the CLI's config (M5); until then the caller passes it explicitly.

## Decisions

**Shape: `dns?: { nameservers: string[]; rebindProtection?: boolean }`.** It mirrors microsandbox's DNS builder, so the mapping in `microsandbox.ts` is direct. `nameservers` holds one to three IPv4 or IPv6 addresses, checked with `node:net`'s `isIP`; host names and `ip:port` forms are rejected, because a resolver given by name would need DNS to find DNS. `rebindProtection` defaults to `true`, so turning it off is always an explicit choice in the spec.

- _Alternative: `allowPrivateAnswers: true`._ Clearer to a reader, but it renames a microsandbox concept and the docs for it would point somewhere else. Rejected; the AGENTS.md entry explains what the flag means.
- _Alternative: turn protection off whenever nameservers are set._ Ties two separate choices together and hides the security-relevant one. Rejected.

**`dns` needs an allowed host.** With no allowed hosts the network is off and the settings would do nothing, which most likely means a mistake in the caller. Failing as an invalid spec matches how a secret without an allowed host is handled.

**No new resolver rule in the network policy.** The spike shows microsandbox reaches the configured nameserver from the host side. The guest still only talks to the built-in resolver, so the policy stays a list of allowed names.

**Smoke test: opt-in variables, same checks.** `LOOPFAB_SANDBOX_SMOKE_DNS` sets the nameserver and `LOOPFAB_SANDBOX_SMOKE_DNS_ALLOW_PRIVATE=1` turns protection off. Both need `LOOPFAB_SANDBOX_SMOKE_NET`. The existing network checks (HTTPS to the allowed host, sandbox-CA issuer check, placeholder-only secret) then run against that host. One more check runs whenever networking is on: `getent hosts example.com` fails. That proves names outside the allow list still don't resolve with custom DNS.

## Risks / Trade-offs

- [Rebinding protection off lets an allowed name resolve to any private address, including the host's LAN] → Only names on the allow list resolve at all, and the spike showed private addresses stay unreachable by IP. A caller turns it off only for a gateway it trusts. The AGENTS.md entry says so.
- [A future microsandbox version changes DNS handling] → The smoke test's DNS mode covers the real behaviour. It is opt-in, because it needs a private network.
- [Smoke DNS mode needs a host the developer can reach] → It is optional and documented as such. The offline and public-host modes are unchanged.

## Migration Plan

Nothing to migrate. The field is optional and no caller sets it yet.
