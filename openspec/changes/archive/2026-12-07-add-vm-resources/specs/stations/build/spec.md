# Spec Delta

## ADDED Requirements

### Requirement: Size the check VM

The build station SHALL create the check VM with the CPU and memory sizes given in its check input, and with the sandbox default when none are given.

#### Scenario: Requested size

- **WHEN** the build input check asks for 4 CPUs and 8192 MiB
- **THEN** the check VM is created with those sizes

#### Scenario: No size

- **WHEN** the build input check gives no size
- **THEN** the check VM is created without CPU or memory settings
