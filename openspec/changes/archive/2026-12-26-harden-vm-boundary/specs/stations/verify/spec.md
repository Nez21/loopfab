# stations/verify Delta

## MODIFIED Requirements

### Requirement: Accept only added test files

The verify station SHALL accept a candidate only when every changed path is a newly added regular file matching an acceptance path, does not start with `-`, has no whitespace or shell characters, and is not runner configuration: a name starting with `.`, `conftest.py`, `package.json`, `pytest.ini`, `tox.ini` or a name containing `.config.`. A rejected or empty candidate SHALL use a repair turn, and with none left SHALL finish as `invalid-candidate` naming the path.

#### Scenario: Modified source file

- **WHEN** the candidate changes an existing source file and no repair is left
- **THEN** verify finishes as `invalid-candidate` naming that file

#### Scenario: Runner configuration

- **WHEN** the candidate adds `test/vitest.config.ts` under an acceptance path
- **THEN** the candidate is rejected

#### Scenario: Path with a space

- **WHEN** the candidate adds `tests/greet by name.test.js`
- **THEN** the candidate is rejected

#### Scenario: Path that reads as an option

- **GIVEN** the acceptance path `**/*.test.ts`
- **WHEN** the candidate adds `--config=evil.test.ts`
- **THEN** the candidate is rejected

## ADDED Requirements

### Requirement: Refuse earlier test paths that read as options

The verify station SHALL NOT run the earlier tests when the path of one of them starts with `-` or contains whitespace. It SHALL treat them as a run without readable results, with a detail that names the path.

#### Scenario: Build adds an option as a test file

- **GIVEN** a head tree with an earlier acceptance file `tests/a --config=evil.test.ts`
- **WHEN** verify runs and every planned scenario passes
- **THEN** no VM runs the earlier tests, and the outcome is `blocked` with a `regression run:` detail that names the file

#### Scenario: Brackets in a path

- **GIVEN** a head tree with the earlier acceptance file `tests/[id].test.ts`
- **WHEN** verify runs
- **THEN** the earlier tests run
