# @loopfab/build

Runs a local build from a fixed Git commit: one agent session, then up to `maxRepairs` repair turns after failed checks. Depends on contracts, sandbox, and Effect; the app selects and binds the agent adapter.

- Keep guest output in scratch Git storage until validated. Never run candidate code on the host or use the caller's index or worktree for capture.
- Keep one agent VM and binding for the whole run; give every attempt its own scratch source and a fresh offline check VM. Publish only the recorded checked tree using an expected-absent branch update.
- Run `pnpm nx test @loopfab/build` for station tests with host Git and VM doubles.

## Real microVM smoke

Build and cache-load the Codex image as documented in `images/agent-codex/AGENTS.md`, or use a cached compatible image with Git and Node.js. Pass its digest reference as `LOOPFAB_BUILD_SMOKE_IMAGE`:

```sh
LOOPFAB_BUILD_SMOKE=1 LOOPFAB_BUILD_SMOKE_IMAGE="$image" \
    pnpm nx test @loopfab/build --skip-nx-cache -- src/__tests__/smoke.test.ts
```

The smoke runs a deterministic agent and `node --test` in separate real VMs without network or credentials. It checks publication on success, preservation of the checked tree, no branch on failure, and VM teardown.
