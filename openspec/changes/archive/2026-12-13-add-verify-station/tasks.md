## 1. Station

- [x] 1.1 JUnit reader and token matching (`junit.ts`). Verify with unit tests over Vitest, node:test and pytest shaped XML, including skipped, todo, errors and a file that fails to load.
- [x] 1.2 Item verdicts and the stage outcome (`verdict.ts`). Verify with a table test over the base/head matrix and the outcome precedence.
- [x] 1.3 Planning, agent turn, add-only check, base and head runs, repairs, publishing and the frozen rerun (`station.ts`, `prompt.ts`). Verify with station tests against the sandbox and agent fakes and a real Git repository.
- [x] 1.4 Run record and resume (`journal.ts`). Verify with tests for a finished head, a quota pause and a changed plan digest.

## 2. Checks

- [x] 2.1 An opt-in real smoke with a small `node --test` fixture repository, gated by `LOOPFAB_VERIFY_SMOKE`. Verify by running it against the real sandbox with a scripted agent turn.

## 3. Wrap-up

- [x] 3.1 Update `packages/stations/verify/AGENTS.md`, run `pnpm check`, archive the change and commit.
