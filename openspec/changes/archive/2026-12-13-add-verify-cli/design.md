## Context

`runVerify` (`@loopfab/verify`) takes an `AttemptInput` plus `id`, `head`, `checkImage`, `acceptance {command, paths, timeoutMs, resources}` and `maxRepairs`, and needs `Sandbox`, `RunState` and `Spec`. It publishes a tests commit, so it needs a git identity. `loopfab review` already resolves a published build's scope: the build run's recorded base and the tip of `loopfab/build/<id>`, with config read from that base.

## Goals / Non-Goals

**Goals:**

- Run verify on a published build from the command line, rerunnable after quota and after a new build.
- Settings in config with flags that override them, like the build check.
- Print verdicts a user can act on without reading the record.

**Non-Goals:**

- A `--preview`: the plan comes from a command in a VM, so a preview without a VM is not possible.
- Workflow steps and routing a failure to a feedback build (`add-verify-step`).

## Decisions

### Scope like review

`loopfab verify <id>` takes the same scope as `loopfab review <id>`: it refuses with exit 2 when the work item has no build record or no `loopfab/build/<id>`, then reads `.loopfab/config.yaml` from the build run's recorded base. The shared code moves to a `builtScope` helper used by both commands. It needs a git identity for the tests commit but not a clean worktree.

### Settings

| Setting      | Flag                   | Config                                | Default                                   |
| ------------ | ---------------------- | ------------------------------------- | ----------------------------------------- |
| Test command | `--acceptance`         | `verify.acceptance.command`           | none: refused with exit 2                 |
| Test paths   | none                   | `verify.acceptance.paths`             | common test locations (below)             |
| Test timeout | `--acceptance-timeout` | `verify.acceptance.timeoutSeconds`    | 600                                       |
| Test image   | `--check-image`        | `verify.acceptance.image`             | `build.check.image`, then the agent image |
| Test VM size | none                   | `verify.acceptance.cpus`, `memoryMib` | microsandbox default                      |
| Repair turns | `--max-repairs`        | `verify.maxRepairs`                   | 1                                         |

The default paths are `**/__tests__/**`, `**/test/**`, `**/tests/**`, `**/*.test.*`, `**/*.spec.*`, `**/*_test.*` and `**/test_*`. The image falls back to `build.check.image` because acceptance tests need the same toolchain as the build check.

### Output

The first line is `verify <id>: <outcome>`. A verdict outcome then lists one line per scenario, `[<verdict>] <capability> / <requirement> / <scenario> (<token>)`, with the reason in brackets when there is one and the failure message indented below. The scenario names come from the run record's plan, loaded after the run. Tests that name no planned scenario are listed as `orphan: <token>`, then `tests: loopfab/verify/<id> <commit>` when published, and `detail:` when the run has one. `plan-failed`, `agent-error` and `invalid-candidate` print their detail, reason or path. `skipped` says there is no spec change or no scenario to verify.

### Exit codes

0 for `passed` and `skipped`, 3 for `quota` (rerun to continue), 4 for `failed`, `inconclusive`, `blocked`, `plan-failed`, `agent-error`, `invalid-candidate` and `branch-conflict`, 1 for a stage failure, 2 when refused.

### Status

`loopfab status` lists verify runs as `verify\t<id>\t<status>\t<outcome>`. `loopfab status <id>` adds a verify section: status, base, head, plan digest, rounds, the last round's verdicts in the same form as the output, and `history: git log refs/loopfab/runs/verify/<id>`.
