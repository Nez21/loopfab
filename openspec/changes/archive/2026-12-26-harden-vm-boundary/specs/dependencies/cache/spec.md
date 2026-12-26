# dependencies/cache Delta

## ADDED Requirements

### Requirement: Accept one bundle format

The host SHALL accept a bundle only when every header is a GNU tar header with a valid checksum for a regular file, or a GNU long name for the next file, and only zero bytes follow the end marker. It SHALL refuse every other header kind, including PAX headers, and SHALL name the reason.

#### Scenario: PAX size record

- **GIVEN** a bundle with a PAX header that gives the next file another size, so that `tar` reads a further file from its data
- **WHEN** the bundle is checked
- **THEN** it is refused

#### Scenario: Files after the end marker

- **WHEN** a bundle holds another header after its end marker
- **THEN** it is refused

#### Scenario: Long path

- **WHEN** a bundle written by the fetch VM holds a file whose path is over 100 bytes long
- **THEN** it is accepted, and the whole path is checked against the cache folders

### Requirement: Pack the delta after the fetch has ended

The host SHALL stop every process the fetch command left in the VM before it packs the cache folders.

#### Scenario: Fetch leaves a process behind

- **GIVEN** a fetch command that starts a background process and exits 0
- **WHEN** the delta is packed
- **THEN** the background process is no longer running

## MODIFIED Requirements

### Requirement: Cache deltas by image and key

The host SHALL store each bundle at `~/.cache/loopfab/dependencies/<image-digest>/<key>.tar` by renaming a complete temporary file, and SHALL reuse a stored bundle instead of fetching again. It SHALL check a stored bundle before each reuse as it checks a new one, and SHALL fetch again and replace a stored bundle that is refused.

#### Scenario: Cached delta

- **GIVEN** a stored bundle for the image and key
- **WHEN** another VM needs the same image and key
- **THEN** no fetch VM starts

#### Scenario: Stored bundle is refused

- **GIVEN** a stored bundle that names a file outside the current `dependencies.cache` folders
- **WHEN** a VM needs the same image and key
- **THEN** a fetch VM runs and its bundle replaces the stored one
