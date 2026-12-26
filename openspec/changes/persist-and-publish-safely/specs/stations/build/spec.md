# stations/build Delta

## ADDED Requirements

### Requirement: Judge a candidate without its ignored additions

The station SHALL remove the additions ignored by the base's tracked ignore rules before it judges the candidate. A removed path SHALL NOT count as a protected input or as a changed dependency file, and the dependencies SHALL be fetched for the tree without it.

#### Scenario: Ignored addition under a protected path

- **GIVEN** a base that ignores `node_modules/` and `build.protected: ["**/package.json"]`
- **WHEN** a candidate stops ignoring `node_modules/`, adds `node_modules/a/package.json` and changes `src/a.ts`
- **THEN** the station checks and publishes the candidate without `node_modules/a/package.json`

#### Scenario: Ignored addition that matches a dependency key

- **GIVEN** a base that ignores `node_modules/`, `dependencies.changes: approve` and `key: ["**/package.json"]`
- **WHEN** a candidate adds `node_modules/a/package.json` to Git and changes no other key file
- **THEN** the outcome lists no changed dependency files, and the delta is the one for the base's key files

#### Scenario: Protected addition that is not ignored

- **GIVEN** a base that ignores `node_modules/` and `build.protected: ["**/package.json"]`
- **WHEN** a candidate adds `node_modules/a/package.json` and `packages/b/package.json`
- **THEN** the station reports `gate-changed` naming `packages/b/package.json` without running the check
