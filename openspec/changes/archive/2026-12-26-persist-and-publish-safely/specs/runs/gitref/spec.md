# runs/gitref Delta

## ADDED Requirements

### Requirement: Load every run that was saved

The adapter SHALL load each run it saved, with every file unchanged, whatever the total size of its files. It SHALL take the sizes to read from the stored tree and not from a fixed limit.

#### Scenario: Run with a large session

- **GIVEN** a paused run saved with a session file of 64 MiB and a 1 MiB check output
- **WHEN** the run is loaded
- **THEN** both files are returned with the same bytes
