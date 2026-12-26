# Tasks

## 1. Build candidates

- [x] 1.1 Remove ignored additions before the protected and dependency checks in `packages/stations/build/src/intake.ts`; tests cover an ignored addition under `build.protected`, under `.loopfab/` and under `dependencies.key`, and a protected addition next to an ignored one
- [x] 1.2 Fetch the dependencies for a snapshot commit of the filtered tree in `packages/stations/build/src/index.ts`; a test on real Git checks that the commit given to the fetch VM lacks the ignored file, and that a stored delta for the base's key files is reused

## 2. Run state

- [x] 2.1 Take the read limit from the stored sizes in `packages/adapters/state-gitref`; tests cover a 64 MiB session with a 1 MiB output, an empty file and a run without files

## 3. Archive and verify

- [x] 3.1 Split `publishCommit` from `publishTree` in `packages/attempt/src/check.ts`; the existing station tests pass without weaker assertions
- [x] 3.2 Create both commits before one branch update in `packages/stations/archive/src/index.ts`; tests cover a tests commit that fails followed by a successful rerun, one `published` event, and a branch that moved during the archive
- [x] 3.3 Compare test files with `ls-tree -z` and use a null ID of the repository's length in archive and verify; tests cover a non-ASCII name that is present, retired and conflicting, and a retired test in a SHA-256 repository for both stations

## 4. Finish

- [x] 4.1 Undo each fix in turn and confirm that a matching test fails
- [x] 4.2 Run a real workflow with a spec change to `archived` in a trial repository and record the branch history
- [x] 4.3 Update the `AGENTS.md` files of the changed packages and `CHANGELOG.md`; `pnpm check` exits 0
