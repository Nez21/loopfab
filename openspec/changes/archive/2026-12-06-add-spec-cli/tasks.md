## 1. Stage namespaces

- [x] 1.1 Give `makeGitRunState` a stage and root its refs under it; reject an invalid stage. Verify with the adapter tests.
- [x] 1.2 Publish build branches at `loopfab/build/<id>`. Verify with the build station tests.

## 2. CLI

- [x] 2.1 Share agent flags, VM settings and preflight between stages; check the stage's branch and run ref. Verify with the existing run and resume tests.
- [x] 2.2 Add `loopfab spec` with `--answers`, the interactive asker and exit code 5. Verify with fake-station tests for published, questions, answered and interactive runs.
- [x] 2.3 List and show runs of every stage in `loopfab status`. Verify with status tests.
- [x] 2.4 Extend the opt-in CLI smoke with a real spec run through the OpenSpec adapter and EGM reviewers. Run it.
- [x] 2.5 Update AGENTS.md files and CHANGELOG, validate the change and run `pnpm check`.
