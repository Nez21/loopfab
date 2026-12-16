## Why

A model endpoint behind a private resolver, such as a Tailscale name, needs `--dns` and `--dns-allow-private` on every run. Without them the agent's turn gets no model response and waits out the whole agent timeout. The resolver belongs to the user's machine, not the repository, so it goes next to `OPENAI_BASE_URL` in the environment instead of in `.loopfab/config.yaml`.

## What Changes

- `LOOPFAB_DNS` supplies the guest resolver when `--dns` is not given.
- `LOOPFAB_DNS_ALLOW_PRIVATE=true` turns off rebind protection when `--dns-allow-private` is not given.
- The existing checks apply to both: the resolver must be an IP address, and allowing private addresses needs a resolver.

## Capabilities

### Modified Capabilities

- `cli/build`: the guest resolver and its private-address switch can come from environment variables.

## Impact

`apps/cli/src/command.ts` flags and their tests, `apps/cli/AGENTS.md` and CHANGELOG. Every command with agent flags (`build`, `spec`, `review`, `verify`, `run`) gets the fallback.
