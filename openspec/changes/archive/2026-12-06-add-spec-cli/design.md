## Context

`runSpec` returns a `questions` outcome and saves the run `paused` with the questions pending. Rerunning with `answers` sends them to the restored session; rerunning without answers returns the same questions without starting a VM. `RunState` is keyed by work item ID and the git-ref adapter stores every run under `refs/loopfab/runs/`.

## Goals / Non-Goals

**Goals:** run the spec stage from the CLI, let a person answer questions in a terminal or through a file, and keep the stages' runs and branches apart.

**Non-Goals:** building from `openspec/changes/<id>`, migrating runs recorded under the old ref layout, and editing questions in an external editor.

## Decisions

### The stage is a property of the store, not of the run ID

`makeGitRunState(repository, stage)` takes a stage name with the work item ID syntax and roots its refs at `refs/loopfab/runs/<stage>/` and `refs/loopfab/checkpoints/<stage>/`. The `RunState` contract and the stations do not change: each station already owns one stage, and the app picks the store for it. Putting the stage into the ID instead would need a second ID syntax in the contract.

### Branches are named by the station

The build station publishes `loopfab/build/<id>`, the spec station `loopfab/spec/<id>`. A user can then keep a spec and its build for one issue side by side.

### Questions are answered in one process when a person is present

When stdin and stdout are terminals, the command asks each question with the effect/cli prompt, shows its context and options, and reruns the spec station with the joined replies. The rerun goes through preflight again, which now finds the recorded run and skips the clean-worktree check. Without a terminal the command prints the questions, the round and the `--answers` rerun, and exits 5. `--answers` reads a UTF-8 file; the station bounds its size. The asker is injected into `makeCli`, so tests drive it without a terminal.

Replies are joined as numbered pairs:

```
1. <question>
Answer: <reply>
```

### One preflight for both stages

Preflight takes the stage's name and a reader that maps its recorded run to `{status, base, issue, outcome}`. Branch and ref names come from the stage. Spec runs use the same agent flags and VM as build runs. `--check-image` defaults to the agent image, which carries the OpenSpec CLI.

### Exit codes

Spec runs reuse the build's codes and add 5 for unanswered questions: 0 published, 1 stage failure, 2 refused, 3 quota, 4 any other outcome, 5 questions.

## Risks / Trade-offs

- [Old run refs become invisible] → acceptable for a local tool before its first release; `git for-each-ref refs/loopfab/runs` still shows them.
- [A branch named `loopfab/build` or `loopfab/spec` blocks the new layout] → Git rejects the publish, which ends as a stage failure naming the ref.
