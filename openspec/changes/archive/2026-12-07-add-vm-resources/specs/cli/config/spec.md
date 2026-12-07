# Spec Delta

## ADDED Requirements

### Requirement: Size the agent and check VMs

The repository config SHALL accept positive integer `agent.cpus` and `agent.memoryMib`, applied to every agent and reviewer VM of a run, and `build.check.cpus` and `build.check.memoryMib`, applied to the build check VM. An unset size SHALL leave the microsandbox default.

#### Scenario: Sized check

- **WHEN** the config sets `build.check.memoryMib: 8192` and `build.check.cpus: 4`
- **THEN** the build check VM is created with 4 CPUs and 8192 MiB

#### Scenario: Sized agent

- **WHEN** the config sets `agent.memoryMib: 4096`
- **THEN** build agents, spec agents and reviewers run in VMs with 4096 MiB

#### Scenario: Invalid size

- **WHEN** the config sets `agent.cpus: 0`
- **THEN** the command is refused with exit code 2 and names `agent.cpus`
