## 1. Archive station

- [x] 1.1 Add `tests: Option<{ commit, files, message }>` to `ArchiveInput`
- [x] 1.2 After the archive, or on the build commit when there's no change folder, add the files in a second commit; skip identical files and end `invalid-candidate` on a different one
- [x] 1.3 End `archived` with the merged file count when the branch moved, `skipped` only when nothing changed
- [x] 1.4 Tests: merge after an archive, merge with no change folder, identical file skipped, conflicting file, branch moved

## 2. Workflow

- [x] 2.1 The archive step loads the latest verify step's record and passes its tests when it ended `passed`
- [x] 2.2 Tests: tests merged after a passed verify; none merged without a verify step

## 3. Repository

- [x] 3.1 Add `**/__tests__/acceptance/**` to `build.protected` in `.loopfab/config.yaml`
- [x] 3.2 CHANGELOG entry
