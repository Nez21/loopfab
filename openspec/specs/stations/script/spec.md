# stations/script Specification

## Purpose

Run one command that the repository configures on a build commit, in a fresh VM without secrets, and report whether it passed. The station never changes the repository.

## Requirements

### Requirement: Run a command on a build commit

The script station SHALL run the given command with `sh -c` in a fresh VM, at the root of a clone of the given build commit. The VM SHALL hold no secret and SHALL reach only the hosts the input allows, or no network when it allows none. The station SHALL discard the VM and SHALL NOT change any branch.

#### Scenario: Command writes files

- **WHEN** the command changes a tracked file and exits 0
- **THEN** the station ends `passed` and every branch of the repository is unchanged

#### Scenario: No allowed hosts

- **WHEN** the input allows no host
- **THEN** the VM is created without network access

### Requirement: Report whether the command passed

The station SHALL end `passed` when the command exits 0, and `failed` with the exit code and output when it exits with another code or with its output so far when it exceeds its timeout. A VM that cannot be created or prepared SHALL be a station failure, not `failed`.

#### Scenario: Command exits with an error

- **WHEN** the command exits 2 and writes to stdout
- **THEN** the station ends `failed` with exit code 2 and that output

#### Scenario: Timeout

- **WHEN** the command is still running at its timeout
- **THEN** the station ends `failed`, marked as timed out, with the output so far

#### Scenario: VM cannot start

- **WHEN** the sandbox cannot create the VM
- **THEN** the station fails and reports neither `passed` nor `failed`

### Requirement: Install dependencies before the command

When the input has dependency settings, the station SHALL install the dependencies of the build commit before the command, from the same cache as the build check. When the dependency fetch fails, the station SHALL NOT run the command and SHALL end `failed` with the fetch command and its output.

#### Scenario: Cached dependencies

- **GIVEN** the build check already fetched the dependencies of the commit for the same image
- **WHEN** the station runs a command
- **THEN** the dependencies are installed with no second fetch

#### Scenario: Fetch fails

- **WHEN** the dependency fetch exits 1
- **THEN** the station ends `failed`, names the fetch command, and does not run the configured command
