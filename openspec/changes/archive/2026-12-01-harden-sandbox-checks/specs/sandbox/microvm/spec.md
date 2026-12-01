# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit mounts only

A VM SHALL see only the host paths the caller mounts. Each mount SHALL be read-only unless the caller marks it writable, and the host path SHALL be an existing absolute directory. No mount's guest path SHALL equal, contain or sit inside `/tmp/loopfab`, the guest folder reserved for the workspace bundle, so the bundle is always written inside the VM and never onto the host.

#### Scenario: Read-only mount refuses writes

- **GIVEN** a host directory mounted read-only at `/source`
- **WHEN** a command in the VM tries to create, change or delete a file under `/source`
- **THEN** the command fails and the host directory is unchanged

#### Scenario: Writable mount reaches the host

- **GIVEN** an empty host directory mounted writable at `/out`
- **WHEN** a command in the VM writes `/out/result.txt`
- **THEN** the file exists in the host directory after the command exits

#### Scenario: Relative or missing host path

- **WHEN** a mount names a relative host path or a path that does not exist
- **THEN** creation fails with an invalid-spec error before anything boots

#### Scenario: Mount over the reserved bundle folder

- **WHEN** a mount's guest path is `/tmp`, `/tmp/`, `/tmp/loopfab` or `/tmp/loopfab/x`
- **THEN** creation fails with an invalid-spec error naming the reserved folder, before anything boots

#### Scenario: Mount next to the reserved bundle folder

- **WHEN** a mount's guest path is `/tmp/loopfab-cache` or `/tmp/other`
- **THEN** the mount is accepted
