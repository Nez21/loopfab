# Spec Delta

## ADDED Requirements

### Requirement: Build again from feedback

`loopfab build <issue|change> --feedback <file>` SHALL run a new build round on the head of the published `loopfab/build/<id>`, with the feedback text appended to the prompt, and SHALL move that branch forward when the round publishes. Each round SHALL be recorded under `refs/loopfab/runs/build-feedback-<n>/<id>`; rerunning continues the last round while it is unfinished and otherwise starts the next one.

#### Scenario: First feedback round

- **WHEN** `loopfab/build/fix-widget` exists and the user runs `loopfab build issues/fix-widget.md --feedback review.txt`
- **THEN** the agent gets the issue followed by `Address this feedback on the current build:` and the file's text, the build bases on the branch head, and a published round moves `loopfab/build/fix-widget` to a commit whose parent is that head

#### Scenario: Next round after a finished one

- **WHEN** feedback round 1 is finished and the user runs `--feedback` again
- **THEN** round 2 starts on the current branch head

#### Scenario: Continue an unfinished round

- **WHEN** round 1 paused on quota and the user reruns with the same feedback file
- **THEN** round 1 continues from its recorded base

#### Scenario: Refused feedback runs

- **WHEN** the branch `loopfab/build/<id>` does not exist, the feedback file is blank or larger than 64 KiB, or an unfinished round was started with different feedback
- **THEN** the command exits 2 before any VM starts
