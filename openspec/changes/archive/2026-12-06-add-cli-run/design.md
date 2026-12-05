# Design: add cli run

## Context

`runBuild` takes a `BuildInput` and needs the `Sandbox` service. `makeCodexAgent(vm, options)` binds the agent for the VM the station creates. The app is the only place that picks concrete adapters.

## Goals / Non-Goals

Goals: one command that runs M1 end to end; refusals before any VM or model call; a report a person can read after the run.

Non-goals: repair turns, configuration files, run state beyond the report, a default branch other than `HEAD`.

## Decisions

- **Base is `HEAD`.** The worktree must be clean so the run matches what the user sees. The issue file itself may be untracked or modified, because the command reads it from disk and the build never uses the worktree.
- **The key comes only from the environment.** The key is read as a redacted config value from the variable named by `--api-key-env` (default `OPENAI_API_KEY`); a flag carrying the key itself would leave it in shell history and process listings. Inside the VM the fixed name `LOOPFAB_API_KEY` holds the sandbox placeholder, so the host variable name never shapes the guest.
- **Flags fall back to environment variables** for the base URL (default `https://api.openai.com/v1`), key variable name, model and agent image, so a shell profile can hold the setup.
- **DNS is opt-in.** `--dns <ip>` sets the guest resolver. Rebind protection stays on unless `--dns-allow-private` is passed, matching the sandbox default.
- **The run ID comes from the issue file name only**, not the path, so `issues/a.md` and `a.md` give the same ID.
- **An existing `loopfab/<id>` branch refuses the run** so a model turn is not spent on a result that cannot be published.
- **Reports live in `<git-common-dir>/loopfab/runs/<id>-<UTC timestamp>/`**: `outcome.json` without check output, and `check.stdout` / `check.stderr` when a check ran. A build failure writes `failure.json`. Refusals write nothing.
- **Exit codes:** 0 published, 1 build failure or defect, 2 refused or bad usage, 3 quota, 4 any other finished outcome. A script can retry on 3 and stop on 4.
- **The core takes the build function as a parameter.** Tests run it with host Git and a fake build; `main.ts` passes `runBuild` and provides `SandboxLive` and Node services.

## Risks / Trade-offs

- `HEAD` may not be the default branch. The user picks the base by checking it out.
- Distinct exit codes only cover the main cases; the report holds the detail.

## Migration Plan

New app; nothing to migrate.
