## Context

The verify station publishes `loopfab/verify/<id>` as the verified head tree plus the added test files, and records the files (`path`, `mode`, `blob`) in its progress. The archive station runs `openspec archive` in an offline VM and moves `loopfab/build/<id>` with compare-and-swap.

## Decisions

- **Host-side merge, no VM.** The files are already checked blobs. The station fetches the tests commit into its scratch source, lays the files over the archive tree with a temporary index, and publishes with compare-and-swap from the archive commit. No command runs, so nothing new needs a sandbox.
- **Two commits.** The archive commit stays as it is, and the tests come in a separate commit using the `tests` message, so each can be reverted alone.
- **Only after a passed verify.** Tests from a `failed` or `inconclusive` verify describe behaviour the build doesn't have, so they would break the suite.
- **Conflicts end the station.** A path the build already holds with other content means the build wrote into the acceptance folder. The station ends `invalid-candidate` rather than picking a side.
- **`archived` means the branch moved.** In `feature` the archive step now ends `archived` even when the build agent archived its own change folder, because the tests still merge.
- **Protection is configuration.** The default acceptance paths also match ordinary unit tests, so protecting them by default would stop builders writing tests. A repository that keeps acceptance tests in their own folder adds it to `build.protected`.

## Risks

- A test merged for a scenario that a later change modifies will fail once that change's build runs it. The whole-suite change must let the verify agent replace tests of modified and removed scenarios, and this repository's build check should then stop running the acceptance folder.
