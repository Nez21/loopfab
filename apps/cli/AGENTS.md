# @loopfab/cli

The `loopfab` command. It is the only package that picks concrete Layers: `SandboxLive`, the Codex agent and Node services. It may depend on every library, station and adapter.

- `loopfab run <issue.md> --check <cmd>` refuses with exit 2 before any VM starts when the host or repository can't support a run. Otherwise it runs one build from `HEAD`, with up to `--max-repairs` (default 2) repair turns, and writes a report under `<git-common-dir>/loopfab/runs/` with `check-<n>.stdout`/`.stderr` per check.
- The model endpoint is any Responses API: `--base-url` or `OPENAI_BASE_URL` (default `https://api.openai.com/v1`). The key is read only from `OPENAI_API_KEY` and reaches the guest under the same name as a placeholder bound to the base URL's host.
- Exit codes: 0 published, 1 failure, 2 refused, 3 quota, 4 any other outcome.
- Unit tests use the sandbox fake and an injected build: `pnpm nx test @loopfab/cli`.

## Real end-to-end smoke

Build the agent image as documented in `images/agent-codex/AGENTS.md`, then:

```sh
LOOPFAB_CLI_SMOKE=1 OPENAI_API_KEY="$key" LOOPFAB_MODEL="$model" LOOPFAB_AGENT_IMAGE="$image" \
    pnpm nx test @loopfab/cli --skip-nx-cache -- src/__tests__/smoke.test.ts
```

Set `OPENAI_BASE_URL` for a non-default endpoint. A resolver that only private DNS can answer needs `LOOPFAB_CLI_SMOKE_DNS=<ip>` and `LOOPFAB_CLI_SMOKE_DNS_ALLOW_PRIVATE=1`. The smoke publishes one real branch in a fixture repository and checks that a 429 from `httpbin.org` ends as quota.
