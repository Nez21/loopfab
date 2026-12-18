## ADDED Requirements

### Requirement: Count commits made outside loopfab

When the run has a build or archive commit, the packet header SHALL show `outside commits: N` after the change size, where N is the number of commits on the build branch after that latest recorded commit. When the branch does not exist it SHALL show `outside commits: branch missing`, and when the recorded commit is not an ancestor of the branch tip it SHALL show `outside commits: branch rewritten`.

#### Scenario: A commit added after the run

- **GIVEN** a finished run whose latest recorded commit is `c1`, and one more commit on `loopfab/build/fix-widget` on top of `c1`
- **WHEN** the user runs `loopfab evidence fix-widget`
- **THEN** the header shows `outside commits: 1`

#### Scenario: Untouched branch

- **GIVEN** a finished run whose build branch is still at its latest recorded commit
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: 0`

#### Scenario: Rewritten branch

- **GIVEN** the build branch was reset to a commit that does not contain the latest recorded commit
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: branch rewritten`

#### Scenario: Deleted branch

- **GIVEN** the build branch was deleted
- **WHEN** the packet is printed
- **THEN** the header shows `outside commits: branch missing`

### Requirement: Count branch conflicts in the loop

`## Loop` SHALL count the steps that ended `branch-conflict` as `branch conflicts: N`, after the approvals.

#### Scenario: A conflicting step

- **GIVEN** a run with one build step that ended `branch-conflict`
- **WHEN** the packet is printed
- **THEN** `## Loop` shows `branch conflicts: 1`
