# @loopfab/build

Runs a local build from a fixed Git commit: one agent session, then up to `maxRepairs` repair turns after failed checks. Candidates may change tests; the outcome lists the existing tests they changed, and paths matching `paths.protected` (from `build.protected`, the `agent-skills` path group, and the dependency key globs under `dependencies.changes: deny`; a glob ending in `/` covers a whole folder, dotfiles included), `.loopfab/` or the fixed folder end as `gate-changed`. Additions that the base's `.gitignore` files ignore are dropped before these checks, and dependencies are fetched for a snapshot commit of the tree without them, named by a scratch branch because VMs fetch only branches. Changed files matching `paths.dependencyKey` are listed in the candidate, the published outcome and the record. With `dependencies` set, the agent VM unpacks the base's delta and the check VM the candidate's (`@loopfab/dependencies`); a failed fetch becomes the check result and goes to the repair turn. Every captured candidate is kept at `refs/loopfab/candidates/build/<id>/<commit>` and listed in the record. Depends on contracts, sandbox, and Effect; the app selects and binds the agent adapter.

- Keep guest output in scratch Git storage until validated. Never run candidate code on the host or use the caller's index or worktree for capture.
- Keep one agent VM and binding for the whole run; give every attempt its own scratch source and a fresh offline check VM. Publish only the recorded checked tree using an expected-absent branch update.
- Record each run through the `RunState` port: `progress.json`, check output and, before a repair, the candidate commit as checkpoint plus the agent session. A recorded run resumes from that checkpoint and session with its pending prompt; it never starts from a different base or issue.
- `fixed` names a folder the candidate may not change except for its listed editable files; a spec change being built uses it.
- Run `pnpm nx test @loopfab/build` for station tests with host Git and VM doubles.

## Real microVM smoke

Build and cache-load the Codex image as documented in `images/agent-codex/AGENTS.md`, or use a cached compatible image with Git and Node.js. Pass its digest reference as `LOOPFAB_BUILD_SMOKE_IMAGE`:

```sh
LOOPFAB_BUILD_SMOKE=1 LOOPFAB_BUILD_SMOKE_IMAGE="$image" \
    pnpm nx test @loopfab/build --skip-nx-cache -- src/__tests__/smoke.test.ts
```

The smoke runs a deterministic agent and `node --test` in separate real VMs without network or credentials. It checks publication on success, preservation of the checked tree, no branch on failure, VM teardown, and that a quota pause resumes from the recorded checkpoint.
