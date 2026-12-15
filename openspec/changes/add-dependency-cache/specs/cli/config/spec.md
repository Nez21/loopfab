## ADDED Requirements

### Requirement: Configure the dependency cache

`.loopfab/config.yaml` SHALL accept a `dependencies:` section with `key` (path globs), `cache` (absolute guest folders), `fetch.command` (text), `fetch.allow` (a list of `host:port`), `fetch.timeoutSeconds`, `fetch.cpus` and `fetch.memoryMib` (positive integers), `changes` and `agentNetwork` (a boolean, false by default). `key`, `cache`, `fetch.command` and `fetch.allow` SHALL all be set when the section is present. Without the section, no delta is fetched or applied.

#### Scenario: Full section

- **WHEN** the config sets `dependencies: { key: [pnpm-lock.yaml], cache: [/opt/pnpm-store], fetch: { command: pnpm fetch --frozen-lockfile, allow: [registry.npmjs.org:443] } }`
- **THEN** the config is accepted, `changes` is `approve` and `agentNetwork` is false

#### Scenario: Missing fetch command

- **WHEN** the config sets `dependencies.key` and `dependencies.cache` but no `dependencies.fetch.command`
- **THEN** the command is refused with exit code 2 and names `dependencies.fetch.command`

#### Scenario: Relative cache folder

- **WHEN** the config sets `dependencies.cache: [store]`
- **THEN** the command is refused with exit code 2 and names `dependencies.cache`

#### Scenario: No section

- **WHEN** the config has no `dependencies:` section
- **THEN** agent, check and acceptance VMs start without a fetch VM or a delta

### Requirement: Choose how dependency changes are handled

`dependencies.changes` SHALL be `deny`, `approve` or `allow`, and SHALL be `approve` when not set.

#### Scenario: Unknown changes value

- **WHEN** the config sets `dependencies.changes: ask`
- **THEN** the command is refused with exit code 2 and names `dependencies.changes`

### Requirement: Configure protected paths

`.loopfab/config.yaml` SHALL accept `build.protected`, a list of path globs, empty by default.

#### Scenario: Protected globs

- **WHEN** the config sets `build.protected: [nx.json, "**/tsconfig*.json"]`
- **THEN** the config is accepted and the build station protects those paths

#### Scenario: Not a list

- **WHEN** the config sets `build.protected: nx.json`
- **THEN** the command is refused with exit code 2 and names `build.protected`
