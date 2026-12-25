# @loopfab/score

Judges one finished change against one rubric with a read-only agent turn in a fresh VM, through `reportTurn` of `@loopfab/attempt`.

- Depends on `@loopfab/attempt`, `@loopfab/sandbox` and `effect` only (`type:station`).
- The input holds the labels without their numeric scores, so the prompt cannot reveal them. The caller turns the label into a score.
- Outcomes: `scored` (label and reason), `not-scored` (`report` for a missing or invalid report, `agent` for a failed turn) and `quota`. There is no repair turn. A VM that cannot be created is a `StageFailure`.
- The judge gets the diff, the changed files and what was asked: the issue, the first prompt of the run and the spec folder, as far as the caller has them. Transcripts of a stage are only there when the rubric judges that stage.
- There is no run record, and the station never writes to the repository.
- Tests run against `makeSandboxFake` and a real git repository.
