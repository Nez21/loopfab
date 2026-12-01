# Spec Delta

## MODIFIED Requirements

### Requirement: Exports are bounded

The export SHALL enforce a maximum number of entries (files and folders together), a maximum size per file, a maximum total size and a maximum folder depth. Defaults are 1,000 entries, 10 MiB per file, 50 MiB in total and a depth of 16, and a caller MAY lower any of them. It SHALL stop reading as soon as a limit is passed, including when a file grows past its listed size while being read.

#### Scenario: Output too large

- **GIVEN** a guest folder whose files add up to more than the total limit
- **WHEN** it is exported
- **THEN** the export fails with an export-rejected error with reason "too-large" before reading past the limit, and no host folder exists

#### Scenario: Too many files

- **GIVEN** a guest folder whose files and folders together outnumber the entry limit
- **WHEN** it is exported
- **THEN** the export fails with an export-rejected error with reason "too-many-files", and no host folder exists
