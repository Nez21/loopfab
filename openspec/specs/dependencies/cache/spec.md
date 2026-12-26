# dependencies/cache Specification

## Purpose

Keep offline VMs fast when a tree's dependencies differ from the image's: one fetch VM per image and dependency key downloads them with only the configured hosts reachable, the host keeps the files it added as a delta, and agent, check and acceptance VMs unpack the delta for their tree before they run.

## Requirements

### Requirement: Key a dependency set by its files

The host SHALL key a commit's dependencies as the SHA-256 of the sorted lines `path NUL blob-id LF` for the files at that commit that match the `dependencies.key` globs. It SHALL read them from git, not from a VM, and SHALL refuse a commit with no matching file.

#### Scenario: Same files, same key

- **GIVEN** two commits whose `pnpm-lock.yaml` and `package.json` files are identical
- **WHEN** both are keyed with `key: [pnpm-lock.yaml, "**/package.json"]`
- **THEN** both get the same key

#### Scenario: A changed lockfile

- **WHEN** a candidate commit changes `pnpm-lock.yaml`
- **THEN** its key differs from the base's key

#### Scenario: No key files

- **WHEN** no file at the commit matches the globs
- **THEN** the run is refused with a message that names `dependencies.key`

### Requirement: Fetch a delta in a registry-only VM

For an image and key with no cached delta, the host SHALL run one fetch VM from that image, without the agent credential and with egress only to the `dependencies.fetch.allow` hosts. The VM SHALL clone the candidate into `/work`, run `dependencies.fetch.command` within the fetch timeout (900 seconds by default), and export as one tar bundle the regular files under the `dependencies.cache` folders that are newer than the start of the command.

#### Scenario: New package

- **GIVEN** an image whose store holds the base's packages, and a candidate whose lockfile adds `kleur@4.1.5`
- **WHEN** the delta is fetched
- **THEN** the bundle holds the store files for `kleur` and the changed store index, and no file that was already in the image

#### Scenario: Another package manager

- **GIVEN** `fetch.command: cargo fetch --locked` and `cache: [/home/agent/.cargo/registry]`
- **WHEN** a delta is fetched for a candidate that changes `Cargo.lock`
- **THEN** the fetch VM runs `cargo fetch --locked`, and the bundle holds only files under `/home/agent/.cargo/registry`

#### Scenario: Other hosts are blocked

- **GIVEN** `fetch.allow` lists only `registry.npmjs.org:443`
- **WHEN** the fetch command requests `https://example.com`
- **THEN** the request fails

#### Scenario: Fetch fails

- **WHEN** the fetch command exits nonzero or times out
- **THEN** no bundle is stored and the caller gets a fetch failure with bounded output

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

### Requirement: Apply a delta before a command

Before a VM runs its command, the host SHALL unpack the delta for the VM's image and the tree's key into the VM as the agent user. It SHALL refuse a bundle that names anything other than regular files under the `dependencies.cache` folders.

#### Scenario: Offline install after the delta

- **GIVEN** the bundle for a candidate that adds `kleur@4.1.5`, in a check VM without network
- **WHEN** the check runs `pnpm install --offline --frozen-lockfile --trust-lockfile`
- **THEN** the install succeeds and `kleur` can be imported

#### Scenario: Bundle path outside the cache folders

- **WHEN** a bundle holds `etc/profile` and `dependencies.cache` is `[/opt/pnpm-store]`
- **THEN** the bundle is refused before any VM unpacks it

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
