# Design

## Context

`bench.ts` runs each trial in a scoped temporary repository and races it against the meter. When the limit wins, the trial is interrupted and its folder, with the transcripts, is removed. The meter keeps one tally for the workflow and one for the judges. Usage is known only when a turn ends, and one build turn can use millions of tokens.

## Goals / Non-Goals

**Goals:**

- The tokens of a trial are never spent without leaving a record, except when the process is killed.
- The user sees the use of tokens grow and can stop early.

**Non-Goals:**

- Resuming an unfinished trial. It starts again from the base.
- Interrupting a turn at the limit. A running turn still finishes and can pass it.
- Counting cached tokens at a lower rate, or prices.
- Surviving a killed process or a reboot in the middle of a trial.

## Decisions

- **Usage per step from events.** The meter opens a step at `stage.started`, adds each `turn.ended` to the step of its event source, and closes it at `stage.ended`. Parallel reviewers share the review step. The existing `usage` and `judging` tallies stay for the comparison.
- **Unfinished trials share the log.** They are entries with `unfinished: 'limit' | 'quota' | 'failure'` and a `reason`, next to finished results in `refs/loopfab/benchmarks/<suite>`. A second ref would need its own service for the same append. `missingTrials` and the means read only finished entries.
- **Save inside the scope of the trial.** An exit handler runs before the temporary folder is removed. It is uninterruptible, calls `keepTrial` and appends the entry when at least one turn ended and no finished entry was stored. A failure to save prints a warning and does not change the exit code.
- **User interruption is not stored.** Ctrl-C removes the trial as before, so that stopping stays fast and an interrupted trial never blocks a later one.
- **Compare with the tokens left.** A trial starts only when the tokens left exceed the largest attempt that the limit cut short at the same version. Finished trials of the same pair do not count, because agents vary and an estimate should not block work. Quota and failures say nothing about the size of a trial, so they do not block either.
- **Refuse before the checks.** The first trial is tested right after the results are read, before the checks of the tasks run in VMs.

## Risks / Trade-offs

- [An unusually costly attempt blocks a trial that might fit next time] → the message names `--max-tokens`, which overrides the suite.
- [A trial just above its last attempt is cut short again] → each attempt raises the known minimum, and progress lines show it early.
- [Transcripts of unfinished trials use space] → they are as small as those of finished ones, and are deleted the same way.
