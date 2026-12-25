# runs/benchmarks Specification

## Purpose

Store the results of benchmark trials with the repository, apart from ordinary runs.

## Requirements

### Requirement: Keep trial results per suite

The service SHALL append opaque one-line entries to the log of a suite and read them in the order they were added. Appends SHALL NOT lose entries of concurrent writers. The Git adapter SHALL use `refs/loopfab/benchmarks/<suite>` and SHALL NOT change any other ref.

#### Scenario: Two appends

- **WHEN** two results are appended to a suite
- **THEN** reading the suite returns both in order

#### Scenario: No results

- **WHEN** a suite without results is read
- **THEN** the service reports that there is no log
