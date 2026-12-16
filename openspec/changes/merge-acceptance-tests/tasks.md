## 1. Archive station

- [ ] 1.1 Add `tests: Option<{ commit, files }>` and `testsMessage` to `ArchiveInput`
- [ ] 1.2 After the archive, or on the build commit when there's no change folder, add the files in a second commit; skip identical files and end `invalid-candidate` on a different one
- [ ] 1.3 End `archived` with the merged file count when the branch moved, `skipped` only when nothing changed
- [ ] 1.4 Tests: merge after an archive, merge with no change folder, identical file skipped, conflicting file, branch moved

## 2. Workflow

- [ ] 2.1 The archive step loads the latest verify step's record and passes its tests when it ended `passed`
- [ ] 2.2 Tests: tests merged after a passed verify; none merged without a verify step

## 3. Repository

- [ ] 3.1 Add `**/__tests__/acceptance/**` to `build.protected` in `.loopfab/config.yaml`
- [ ] 3.2 CHANGELOG entry
