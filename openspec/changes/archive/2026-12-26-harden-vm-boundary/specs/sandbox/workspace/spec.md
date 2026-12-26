# sandbox/workspace Delta

## ADDED Requirements

### Requirement: Ignore the Git settings of the working copy

The sandbox SHALL commit and export with a Git folder it creates for that commit, and SHALL NOT read `/work/.git`. Settings, filters, attributes, exclude lists and objects that a process in the VM left in `/work/.git` SHALL have no effect. The `.gitignore` and `.gitattributes` files of the working tree SHALL still apply.

#### Scenario: Agent configures a filter

- **GIVEN** a process in the VM set a `clean` filter in `/work/.git/config` and assigned it to every file
- **WHEN** the working copy is committed
- **THEN** the filter command does not run and the commit holds the files as they are

#### Scenario: Agent hides a file

- **GIVEN** a new file listed in `/work/.git/info/exclude`
- **WHEN** the working copy is committed
- **THEN** the commit holds the file

#### Scenario: Agent removes the Git folder

- **GIVEN** a process in the VM deleted `/work/.git` and edited a file
- **WHEN** the working copy is committed and exported
- **THEN** the bundle holds one commit on the base with the edit

### Requirement: Limit the time to commit and export

Each Git command that commits or exports SHALL end after 10 minutes, and the operation SHALL then fail with a timeout error.

#### Scenario: Git hangs

- **WHEN** a Git command does not end while the working copy is committed
- **THEN** the operation fails with a timeout error after 10 minutes
