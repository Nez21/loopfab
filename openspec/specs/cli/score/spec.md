# cli/score Specification

## Purpose

Let a repository define how the quality of a finished run is judged, and score runs on command without affecting them.

## Requirements

### Requirement: Define scorers in the repository

A scorer SHALL be a file `.loopfab/scorers/<name>.md` with YAML frontmatter and a rubric as its body. The frontmatter SHALL hold `labels`, each with a `value`, a `score` from 0 to 1 and an optional `description`, and `passingScore` from 0 to 1. It MAY hold a `description` and a `target`. `loopfab score` SHALL read scorers from the commit at `HEAD`, not from the base of the run.

#### Scenario: Rubric changed after the run

- **GIVEN** a run that finished before `scope.md` was changed and committed
- **WHEN** the user runs `loopfab score <id>`
- **THEN** the run is judged with the committed version of `scope.md`

### Requirement: Refuse invalid scorers

`loopfab score` SHALL exit 2 before any VM starts, naming the file, when any scorer has invalid frontmatter, an unknown key, fewer than 2 or more than 20 labels, a repeated label value, no label at or above `passingScore`, no label below it, or a blank rubric. It SHALL also refuse a file that is not a regular UTF-8 `.md` file of at most 16 KiB, a name that is not lowercase letters, digits and single hyphens, and more than 50 scorers.

#### Scenario: Labels that all pass

- **WHEN** every label of `scope.md` scores at or above its `passingScore`
- **THEN** the command exits 2 and names `.loopfab/scorers/scope.md`

#### Scenario: Problem in a scorer that was not selected

- **GIVEN** a valid `scope.md` and an invalid `tests.md`
- **WHEN** the user runs `loopfab score <id> --scorer scope`
- **THEN** the command exits 2 and names `tests.md`

### Requirement: Score the latest build of a run

`loopfab score <id>` SHALL score the latest published build commit of the workflow run `<id>` against the workflow's base commit. Without a workflow run it SHALL use the standalone build run `<id>`. It SHALL score the build commit even when verify or archive added commits after it. It SHALL exit 2 when no build was published or a commit no longer exists.

#### Scenario: Finished feature run

- **GIVEN** a `feature` run that ended `done`
- **WHEN** the user runs `loopfab score fix-widget`
- **THEN** the judge sees the last build commit, with its spec change not yet archived

#### Scenario: Nothing built

- **WHEN** the run stopped before a build was published
- **THEN** the command exits 2 and says so

### Requirement: Tell the judge what was asked

The command SHALL give the judge the spec change folder when the scored commit has one, the prompt of the run's first kept turn when there is one, and the text of `--issue <file>` when it is set. It SHALL exit 2 when it has none of them, and when the issue text differs from the one the run recorded.

#### Scenario: Run without a spec

- **GIVEN** a `fix` run, which has no spec change, with kept transcripts
- **WHEN** the user runs `loopfab score fix-widget` without `--issue`
- **THEN** the judge gets the prompt of the first build turn, which holds the issue

#### Scenario: Nothing says what was asked

- **GIVEN** a `fix` run without transcripts
- **WHEN** the user runs `loopfab score fix-widget` without `--issue`
- **THEN** the command exits 2 and says to pass the issue file with `--issue`

#### Scenario: Edited issue

- **WHEN** the file given with `--issue` changed since the run started
- **THEN** the command exits 2 and says that the issue changed

### Requirement: Judge how a stage worked

A scorer MAY set `target` to `change`, the default, or to `spec`, `build`, `review` or `verify`. For a stage the judge SHALL also get the kept turns of that stage from the scored run, over all its steps. For `change` it SHALL NOT get any turn's activity. When the run has no kept turn of the stage, the command SHALL report the scorer as not scored without starting a VM.

#### Scenario: Build with a repair

- **GIVEN** a run whose steps `build` and `repair` each had one turn
- **WHEN** a scorer with `target: build` runs
- **THEN** the judge gets both turns and the diff

#### Scenario: Older run of the same work item

- **GIVEN** transcripts of an earlier run of the same work item on another base commit
- **WHEN** the current run is scored
- **THEN** the judge does not get the turns of the earlier run

#### Scenario: Run without transcripts

- **WHEN** a scorer with `target: build` runs on a run that kept no transcripts
- **THEN** the command prints that there are no `build` transcripts, starts no VM for that scorer and exits 1

### Requirement: Choose scorers

`loopfab score <id>` SHALL run every scorer in name order. `--scorer <name>`, which MAY be repeated, SHALL limit it to those names. An unknown name SHALL exit 2 and list the scorers. A repository without scorers SHALL exit 2 and name `.loopfab/scorers/`.

#### Scenario: Unknown scorer

- **WHEN** the user passes `--scorer scop` and the repository has `scope` and `tests`
- **THEN** the command exits 2 and lists `scope` and `tests`

### Requirement: Report and store each score

For each scorer the command SHALL print the label, its score, whether it reaches `passingScore`, and the reason. It SHALL store each result as soon as it is known, with the time, scorer, target, the Git blob ID of its file, model, base and scored commits, label, score, `passingScore` and reason. A result that cannot be stored SHALL exit 1 after it is printed.

#### Scenario: Second scorer hits quota

- **WHEN** the first scorer gives a label and the second ends on quota
- **THEN** the first result is stored and the command exits 3

### Requirement: Keep scores out of the run

A label below `passingScore` SHALL NOT change the exit code. The command SHALL exit 0 when every scorer gave a label, 1 when any could not, and 3 on quota. It SHALL continue with the next scorer after one that could not be scored, and SHALL NOT change branches or the state of the run.

#### Scenario: Failing score

- **WHEN** the only scorer gives a label below `passingScore`
- **THEN** the command prints `not passing` and exits 0

#### Scenario: One scorer without a label

- **WHEN** the first of two scorers reports an unknown label and the second gives a declared one
- **THEN** the second result is stored and the command exits 1

### Requirement: Configure the judge

`score.agent` SHALL accept the same keys as the `agent` section of a stage and resolve them in the same order, falling back to the top-level `agent`. The command SHALL read the config from the commit at `HEAD`. Stage instruction files and skills SHALL NOT apply to the judge.

#### Scenario: Another model for the judge

- **GIVEN** `agent.model: model-a` and `score.agent.model: model-b`
- **WHEN** the user runs `loopfab score <id>`
- **THEN** the judge uses `model-b`
