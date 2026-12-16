## ADDED Requirements

### Requirement: Configure commit messages

`.loopfab/config.yaml` SHALL accept `commits` with optional `spec`, `build`, `tests` and `archive` templates. Each template SHALL be one line containing `{id}`; loopfab SHALL replace `{id}` with the work item ID and use the result as the message of that kind of commit, in single stages and in workflows. A kind with no template SHALL keep its default message.

#### Scenario: Configured build message

- **GIVEN** the base commit's config sets `commits.build: "chore(loopfab): build {id}"`
- **WHEN** a build for `fix-widget` publishes
- **THEN** its commit message is `chore(loopfab): build fix-widget`

#### Scenario: No template

- **WHEN** the config has no `commits` section
- **THEN** a build for `fix-widget` commits with `loopfab: fix-widget`

#### Scenario: Template without the ID

- **WHEN** the config sets `commits.build: "feat(app): add it"`
- **THEN** the command is refused with exit code 2 and names `commits.build`

#### Scenario: Unknown kind

- **WHEN** the config sets `commits.merge`
- **THEN** the command is refused with exit code 2 and names `commits.merge`
