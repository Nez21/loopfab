## ADDED Requirements

### Requirement: Take disputes out of the candidate

A candidate MAY add `.loopfab-build/disputes.md`. The build station SHALL remove that file from the tree it checks and publishes and keep its text with the candidate. The published outcome and the run record SHALL carry the text of the last candidate's file. A file larger than 16 KiB SHALL end the build `invalid-candidate` with that path.

#### Scenario: Disputes stay off the branch

- **WHEN** a candidate changes `src/greet.ts` and adds `.loopfab-build/disputes.md`
- **THEN** `loopfab/build/<id>` has the change to `src/greet.ts` but no `.loopfab-build/disputes.md`, and the published outcome carries the file's text

#### Scenario: Only a disputes file

- **WHEN** a candidate adds only `.loopfab-build/disputes.md`
- **THEN** the build ends `no-changes`

#### Scenario: Oversized disputes file

- **WHEN** a candidate adds a 20 KiB `.loopfab-build/disputes.md`
- **THEN** the build ends `invalid-candidate` naming that path
