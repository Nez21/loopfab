## ADDED Requirements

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
