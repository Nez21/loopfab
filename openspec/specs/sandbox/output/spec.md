# sandbox/output Specification

## Purpose

Moves results out of a VM without giving the agent a writable host mount. After the agent's processes are stopped, the host reads files from the guest and writes them into a new host folder that it owns, accepting only plain files and folders within fixed limits. Stages whose result is a folder (code review findings, research notes, the agent's submission) use this directly, and the commit path uses it to carry its bundle.

## Requirements

### Requirement: Stop guest processes before export

Before an export reads anything, the sandbox SHALL be able to kill every process in the VM that the caller started, including background processes those started, and leave the VM able to run further commands.

#### Scenario: Background writer is stopped

- **GIVEN** a process in the VM that keeps appending to a file under the output folder in the background
- **WHEN** the guest processes are stopped
- **THEN** the process is gone, the file stops growing, and a following command in the VM still runs

### Requirement: Export a folder from the VM

The sandbox SHALL copy a guest folder into a host folder the caller names, which must not exist yet. It SHALL build the copy in a temporary sibling folder and move it into place only when the whole export succeeds, so the host folder is either complete or absent. It SHALL copy only regular files and folders, keep empty folders, and write file contents only. It SHALL NOT keep modes, owners or timestamps from the guest.

#### Scenario: Folder copied

- **GIVEN** a guest folder `/artifacts` holding `report.md` and `notes/a.txt`
- **WHEN** it is exported to a host folder that does not exist
- **THEN** the host folder holds exactly `report.md` and `notes/a.txt` with the same bytes, and the export returns the number of files copied and their total bytes

#### Scenario: Target already exists

- **WHEN** an export names a host folder that already exists
- **THEN** the export fails with an export-rejected error before reading the guest, and the existing folder is unchanged

#### Scenario: Guest folder missing

- **WHEN** the guest folder does not exist
- **THEN** the export fails with an export-rejected error with reason "missing", and no host folder is created

### Requirement: Reject anything that is not a plain file or folder

The export SHALL fail, without creating the host folder, when the guest folder contains a symbolic link, a device, a socket, a FIFO or any other non-regular entry, and the error SHALL name the guest path. Entries are never silently dropped.

#### Scenario: Symlink in the output

- **GIVEN** `/artifacts/leak` is a symlink to `/etc/passwd`
- **WHEN** `/artifacts` is exported
- **THEN** the export fails with an export-rejected error with reason "symlink" naming `/artifacts/leak`, and no host folder exists

### Requirement: Names are safe on every host

Each path segment SHALL be non-empty, at most 255 bytes, not `.` or `..`, and free of `/`, NUL and control characters. Two entries in one folder whose names differ only by letter case SHALL be rejected, so the copy is the same on case-insensitive file systems.

#### Scenario: Case collision

- **GIVEN** `/artifacts` holding both `Report.md` and `report.md`
- **WHEN** it is exported
- **THEN** the export fails with an export-rejected error with reason "bad-name", and no host folder exists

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

### Requirement: Export a single file

The sandbox SHALL copy one regular guest file to a host path that must not exist yet, under a byte limit, writing to a temporary sibling and renaming it into place. A symlink or other non-regular file is rejected the same way as in a folder export.

#### Scenario: File copied

- **WHEN** a regular guest file under the limit is exported to a new host path
- **THEN** the host file has the same bytes, and the export returns its size
