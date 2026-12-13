## ADDED Requirements

### Requirement: Configure acceptance tests

`.loopfab/config.yaml` SHALL accept a `verify:` section with `acceptance.command` (text), `acceptance.paths` (a list of path globs), `acceptance.timeoutSeconds`, `acceptance.cpus` and `acceptance.memoryMib` (positive integers), `acceptance.image` (text) and `maxRepairs` (an integer of at least 0). Without `acceptance.paths` the tests may be added under `**/__tests__/**`, `**/test/**`, `**/tests/**`, `**/*.test.*`, `**/*.spec.*`, `**/*_test.*` and `**/test_*`.

#### Scenario: Default paths

- **WHEN** the config sets no `verify.acceptance.paths`
- **THEN** the verify agent may add `tests/greet.test.js`

### Requirement: Resolve acceptance settings

`loopfab verify` SHALL take the command from `--acceptance`, then the config, with no default; the timeout from `--acceptance-timeout`, then the config, then 600 seconds; the image from `--check-image`, then `verify.acceptance.image`, then `build.check.image`, then the agent image; and the repair turns from `--max-repairs`, then the config, then 1.

#### Scenario: Command from the config

- **GIVEN** a base commit whose config sets `verify.acceptance.command`
- **WHEN** the user runs `loopfab verify <id>` without `--acceptance`
- **THEN** the acceptance tests run with the configured command

#### Scenario: Image from the build check

- **GIVEN** a config that sets `build.check.image` and no `verify.acceptance.image`
- **WHEN** the user runs `loopfab verify <id>`
- **THEN** the acceptance tests run in the build check image

#### Scenario: Invalid timeout

- **WHEN** the config sets `verify.acceptance.timeoutSeconds: 0`
- **THEN** the command is refused with exit code 2 and names the setting
