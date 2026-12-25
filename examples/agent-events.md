# Live agent events

`loopfab spec`, `loopfab build`, `loopfab review`, and `loopfab run` show agent messages, commands, and lifecycle events as they happen. Human output labels transcript lines with the work item, stage, step, VM, and turn when available.

```sh
loopfab build issues/fix-widget.md
loopfab spec issues/fix-widget.md --json
loopfab build issues/fix-widget.md --json
loopfab review fix-widget --preview --json
loopfab run fix issues/fix-widget.md --json
```

With `--json`, stdout carries one UTF-8 JSON object per line. Summaries and interactive prompts go to stderr. With stdout piped, answer an interview by saving your replies to a file and rerunning with `--answers <file>`. The `question.asked` event includes the questions and the rerun vector in `rerunArgs`, with managed secrets redacted per argument. When the arguments can be displayed exactly, `rerun` contains their POSIX shell representation. Replace the `<file>` placeholder with the new answers file.

## Version 1

```json
{
  "version": 1,
  "type": "turn.ended",
  "timestamp": "2026-12-07T15:00:00.000Z",
  "sequence": 7,
  "workItem": "fix-widget",
  "stage": "build",
  "step": "build",
  "vm": "28d085ca-6fed-4fa9-95e5-24d9c116503e",
  "turn": "bd6771b1-ce89-4fd7-aa31-acb2e5cb0db3",
  "data": { "outcome": "succeeded" }
}
```

Every event has `version`, `type`, `timestamp` (UTC), `sequence` (increasing within one invocation), and `data`. Source fields appear where applicable. A workflow uses its configured step ID. A standalone command uses the stage name as its step. A VM keeps its ID across repair turns, and each turn has a distinct ID. Review turns include `turnLabel` and, where applicable, `group` or `reviewer`.

| Events                                                                       | Data                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent.message`                                                              | `itemId` and `text`                                                                                                                                                        |
| `agent.command.started`, `agent.command.ended`                               | `itemId` and `command`, with `output` and `exitCode` on end when available. Match a command's events by turn and item ID.                                                  |
| `agent.files.changed`                                                        | `itemId`, `changes` with a `path` and `kind` (`add`, `update` or `delete`) each, and `outcome` (`applied` or `failed`). Files changed by a shell command are not reported. |
| `stage.started`, `stage.ended`, `turn.started`, `turn.ended`                 | `outcome` on end, with `reason` and `exitCode` when available                                                                                                              |
| `check.started`, `check.ended`, `review.group.started`, `review.group.ended` | `name` and, on end, `outcome` and any available `exitCode`                                                                                                                 |
| `question.asked`                                                             | `questions` with `number`, `question`, and any `context` or `options`, plus `rerun` and `rerunArgs`                                                                        |
| `run.state.saved`                                                            | `ref`, `revision`, `status`, and `checkpointRef` and `checkpointCommit` when retained                                                                                      |
| `published`                                                                  | `branch` and `commit`                                                                                                                                                      |
| `command.ended`                                                              | `outcome` and `exitCode`, plus `preview` for review previews or rerun details for pauses and retryable failures                                                            |

## Keep a paused run in CI

Use `run.state.saved` to act on the committed revision. `turn.ended` can arrive before capture, checks, and the state save. This Bash example uses `jq` to keep a paused workflow's run and any paused stage checkpoints reachable under separate local refs.

```bash
set -o pipefail
loopfab run fix issues/fix-widget.md --json |
while IFS= read -r event; do
    if jq -e '.type == "run.state.saved" and .data.status == "paused"' >/dev/null <<< "$event"; then
        ref=$(jq -r '.data.ref' <<< "$event")
        revision=$(jq -r '.data.revision' <<< "$event")
        git update-ref "refs/ci/${ref#refs/}" "$revision" || exit 1
        checkpoint_ref=$(jq -r '.data.checkpointRef // empty' <<< "$event")
        if [[ -n $checkpoint_ref ]]; then
            checkpoint_commit=$(jq -r '.data.checkpointCommit' <<< "$event")
            git update-ref "refs/ci/${checkpoint_ref#refs/}" "$checkpoint_commit" || exit 1
        fi
    fi
done
```

With `GITHUB_ACTIONS=true`, Loopfab protects guest text from being interpreted as workflow commands on both streams.

Each write waits for its stream. An open pipe whose reader stops reading stalls the command. Closing the pipe interrupts the command and runs cleanup.

Both modes redact Loopfab-managed secret values. Agent messages and command output can still contain repository files, paths, or secrets read from the repository. Use these commands only with repositories whose contents you can expose in CI logs.
