## MODIFIED Requirements

### Requirement: Validate the candidate against the base

The station SHALL validate the incoming Git bundle and require one candidate commit with the fixed base as its only parent. It SHALL reject unsupported tree entries and additions, deletions, or modifications of protected check inputs. Test files SHALL NOT be protected inputs unless they are configured as protected. It SHALL omit newly added paths ignored by the base's tracked ignore rules, not by candidate or host-local rules.

#### Scenario: The bundle does not describe a single child

- **WHEN** a malformed bundle or a bundle with an unexpected ref or parent is submitted
- **THEN** the station rejects it before starting a check or updating a branch

#### Scenario: The candidate adds a submodule

- **WHEN** the candidate contains a Git link instead of an ordinary file, executable, or symlink
- **THEN** the station rejects the candidate before starting a check

#### Scenario: The candidate changes a protected input

- **WHEN** the candidate adds, deletes, or modifies a protected input
- **THEN** the station reports `gate-changed` naming the path without running the check

#### Scenario: The candidate changes an existing test

- **WHEN** the candidate modifies, deletes, or renames a test file present in the base and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: The candidate adds a test

- **WHEN** the candidate adds a new test file and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: An addition is ignored by the base

- **WHEN** a candidate adds a path ignored by the base and changes its own ignore rules to allow that path
- **THEN** the new path is omitted from the candidate that will be checked and published

### Requirement: Keep every candidate

The station SHALL fetch each captured candidate commit into the host repository at `refs/loopfab/candidates/build/<id>/<commit>`, list the candidates in order in the run record and outcome, and SHALL NOT delete these refs.

#### Scenario: Gate changed

- **WHEN** a candidate changes a protected input
- **THEN** the outcome is `gate-changed` and the candidate commit remains reachable from its candidate ref

#### Scenario: Several attempts

- **WHEN** a run makes a repair and finishes `check-failed`
- **THEN** both candidates have refs and the run record lists them in order

## ADDED Requirements

### Requirement: Protect configured paths

The station SHALL treat as protected check inputs the paths matching the base config's `build.protected` globs and, when `dependencies.changes` is `deny`, the paths matching `dependencies.key`, in addition to `.loopfab/` and the fixed folder. It SHALL NOT protect any other path by its name.

#### Scenario: Configured path changed

- **GIVEN** `build.protected: [nx.json]`
- **WHEN** the candidate adds, deletes, or modifies `nx.json`
- **THEN** the station reports `gate-changed` naming `nx.json` without running the check

#### Scenario: A manifest that is not configured

- **GIVEN** no `build.protected` and no `dependencies:` section
- **WHEN** the candidate modifies `package.json`
- **THEN** the station validates the candidate and runs the check

#### Scenario: Dependency changes denied

- **GIVEN** `dependencies.changes: deny` and `dependencies.key: [Cargo.lock]`
- **WHEN** the candidate modifies `Cargo.lock`
- **THEN** the station reports `gate-changed` naming `Cargo.lock` without running the check

### Requirement: Report changed dependency files

When `dependencies.changes` is `approve` or `allow`, the station SHALL check and publish a candidate that changes paths matching `dependencies.key` like any other, and SHALL list those paths in its outcome and run record.

#### Scenario: Lockfile changed

- **GIVEN** `dependencies.changes: approve` and `key: [pnpm-lock.yaml, "**/package.json"]`
- **WHEN** a candidate that changes `pnpm-lock.yaml` and `apps/cli/package.json` passes its check
- **THEN** the outcome is `published` and lists both paths as changed dependency files

#### Scenario: No dependency change

- **WHEN** a published candidate changes no key file
- **THEN** the outcome lists no changed dependency files

### Requirement: Name the protected paths in prompts

The build and repair prompts SHALL list the `build.protected` globs and, when `dependencies.changes` is `deny`, the `dependencies.key` globs, as files the agent must not change. They SHALL NOT forbid other manifests or lockfiles.

#### Scenario: Dependencies allowed

- **GIVEN** `build.protected: [nx.json]` and `dependencies.changes: approve`
- **WHEN** a repair prompt is built
- **THEN** it names `nx.json` as protected and does not forbid changing lockfiles

### Requirement: Fetch the candidate's dependencies before the check

When the repository config has a `dependencies:` section, the station SHALL get the delta for the check image and the candidate tree's key before the check VM starts, and SHALL unpack it into the check VM before the check command. A fetch failure SHALL count as a failed check: it SHALL prevent publication, and its bounded output SHALL be the diagnostics given to the repair turn. The check VM SHALL stay without network access.

#### Scenario: Candidate adds a library

- **GIVEN** a candidate whose lockfile adds `kleur@4.1.5`, and a check image built from the base
- **WHEN** the check runs `pnpm install --offline --frozen-lockfile --trust-lockfile && pnpm check`
- **THEN** the install finds `kleur` and the check VM made no network request

#### Scenario: The registry check refuses a package

- **WHEN** the fetch command fails because a package is newer than the release-age limit
- **THEN** nothing is published, and the repair turn gets the fetch output

#### Scenario: Lockfile unchanged

- **GIVEN** a candidate with the base's key files, and a cached delta for that image and key
- **WHEN** the check runs
- **THEN** no fetch VM starts

### Requirement: Give the agent the base's dependencies

When the repository config has a `dependencies:` section, the station SHALL unpack the delta for the agent image and the base tree's key into the agent VM before the agent session starts. When `dependencies.agentNetwork` is true, the agent VM SHALL also allow the `dependencies.fetch.allow` hosts. The agent VM SHALL NOT get those hosts otherwise.

#### Scenario: Agent adds a library

- **GIVEN** `dependencies.agentNetwork: true` and `fetch.allow: [registry.npmjs.org:443]`
- **WHEN** the agent runs `pnpm add kleur`
- **THEN** the install reaches the registry, and the candidate's lockfile adds `kleur`

#### Scenario: Agent network off

- **GIVEN** `dependencies.agentNetwork` is false
- **WHEN** the agent requests `https://registry.npmjs.org`
- **THEN** the request fails
