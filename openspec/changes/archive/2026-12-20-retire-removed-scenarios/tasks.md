## 1. Removed scenarios

- [x] 1.1 Add `removed` to `SpecScenario.operation`
- [x] 1.2 Print the touched capabilities' main specs in the OpenSpec scenarios command and read removed scenarios from them
- [x] 1.3 Adapter tests for removed, renamed and modified requirements

## 2. Verify station

- [x] 2.1 Split removed scenarios out of the plan as retired tokens
- [x] 2.2 Find retired files among the earlier acceptance files and leave them out of the base, head, regression and published trees; record them and reapply them on a frozen rerun
- [x] 2.3 List retired files in the verify prompt
- [x] 2.4 Verify a plan with no items but retired files without an agent turn
- [x] 2.5 Station tests

## 3. Archive and CLI

- [x] 3.1 Remove retired files in the archive tests commit; skip missing ones and refuse changed ones
- [x] 3.2 Pass retired files from the verify record to the archive step
- [x] 3.3 Print retired files in `loopfab verify` and the archive step summary
- [x] 3.4 Tests

## 4. Repository

- [x] 4.1 Exclude `**/__tests__/acceptance/**` from package `test` scripts
- [x] 4.2 CHANGELOG and `AGENTS.md` files
