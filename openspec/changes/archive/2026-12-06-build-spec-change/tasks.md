## 1. Port and adapter

- [x] 1.1 Add `Spec.implementation(id)` returning the change directory, prompt and editable files, and extend the spec fake. Verify with the contract tests.
- [x] 1.2 Implement it in the OpenSpec adapter with `tasks.md` as the only editable file. Verify with the adapter tests.

## 2. Build station

- [x] 2.1 Add `BuildInput.fixed` and report `gate-changed` for additions, changes and deletions inside the fixed directory other than its editable files. Verify with build station tests for each case and for an edited `tasks.md`.

## 3. CLI

- [x] 3.1 Let `loopfab build` take a change folder committed at `HEAD`, refusing folders the adapter does not own or that are missing from `HEAD`. Verify with CLI tests for a published change build, a refused uncommitted folder and a refused foreign folder.
- [x] 3.2 Extend the opt-in CLI smoke to build a spec change and run it. Update AGENTS.md files and CHANGELOG, validate the change and run `pnpm check`.
