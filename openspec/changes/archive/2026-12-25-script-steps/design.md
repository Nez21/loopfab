# Design

## Context

- The step kinds are a schema union in `apps/cli/src/workflow.ts`, told apart by their key: `stage`, `gate` or `tool`. `KIND_TRAITS` and the diagram colour tables do not compile until a new kind has an entry.
- `runCheck` in `@loopfab/attempt` runs build checks offline. `checkDependencies` lives in `@loopfab/build`; lint lets a station depend only on libraries.
- VM labels hold at most 32 characters, fewer than a step name may have.
- Configuration, and so the command, is read from the base commit. A build cannot change it.

## Goals / Non-Goals

**Goals:**

- Run a repository's own command at any point after a build, with its own route.
- Keep the guarantees of build checks: fresh VM, no secrets, network closed by default.

**Non-Goals:**

- Commands that change the branch, such as formatters.
- Secrets in script VMs, and private DNS: like the dependency fetch, script VMs do not use `--dns`.
- `agent` steps. They need per-step agent settings and a report format, and are designed with the scorers in the next change.
- Commands before the first build, and patching script steps. `extends` names only built-ins, and those have none.

## Decisions

- **Two kinds of custom step, told apart by key.** `script: <command>` needs no model, and its exit code decides `passed` or `failed`. `agent: <name>` will name a prompt file, use model settings, instructions and skills, and end `clean` or `findings` from its report. They share only `on` and `maxRuns`. One `custom` kind with a `type` would accept keys that do not fit it. The recorded stage and the event stage are `script`.
- **`script` holds a shell command.** `script: ./scripts/audit.sh` runs a file of the build commit, so no second key for files is needed. A build can change such a file unless `build.protected` lists it; the example says so.
- **Settings sit on the step.** Two commands often need different hosts and timeouts, so a shared `commands:` section would only add indirection.
- **Two outcomes.** A timeout is `failed`, as it is for the build check. A separate outcome would stop every workflow that forgot to route it. A VM that cannot start is a station failure, so a rerun retries it and no build is asked to repair it.
- **A new station, `@loopfab/script`.** It clones the build commit itself, as the archive station does, so commands see the real commit and its history. It keeps no run record: a rerun repeats the command.
- **`checkDependencies` moves to `@loopfab/attempt`.** Build and script then share the cache key and the failure handling. The verify station keeps its own version, which returns test results.
- **Script steps count against `maxSteps`.** Each one costs a VM. A loop of commands therefore always ends, and the check for free loops needs no change.
- **The VM label is `script`.** Events already carry the step name. Events and telemetry do not hold the command text.
- **The step record gains an optional `exitCode`.** A failed command without one timed out. Records from earlier runs stay readable.

## Risks / Trade-offs

- A failure that no build can fix, such as a registry outage during an audit, goes to the repair step anyway → `maxRuns` and `maxSteps` bound it, and the example comment says so.
- The command can call scripts that the build changed, and with `allow` those scripts reach the listed hosts → the VM holds only the repository and no secret, the network is closed by default, and the docs say so.
- Command output reaches the build prompt, and it may hold text from the network → the build runs in its sandbox and its candidate is checked as usual.
- A step added to `feature` uses up its limit of 12 sooner → the docs mention raising `maxSteps`.
