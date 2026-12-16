## Context

The verify agent writes acceptance tests on the build commit. The host takes its candidate as a git bundle, accepts only new files under the acceptance paths, runs them on base and head, and judges each scenario from JUnit. Scenarios with no test case are `missing` and get repair turns until none are left.

## Goals / Non-Goals

**Goals:**

- Let the verify agent say why a scenario can't be tested, instead of spending repair turns on it or writing a weak test.
- Keep the reasons visible to the person reading the result.

**Non-Goals:**

- Judging at the spec stage whether a scenario is testable. That is a later change.
- Letting the builder dispute a test. That is `add-verify-disputes`.

## Decisions

- **A file, not a test convention.** Skipped tests don't carry a reason in every runner's JUnit, and the prompt already forbids skips. One Markdown file at a fixed path works with any runner. It sits outside the acceptance paths under a dot folder, so no test runner picks it up.
- **The test wins.** If head has a case for a declared token, the case is judged as usual and the declaration is ignored. That keeps the rule simple and never hides a real result.
- **Not-testable doesn't pass.** It counts toward neither side. A change whose every scenario is declared ends `inconclusive` (nothing passed), which routes like today. A change with some passing scenarios and the rest declared can end `passed`; the reasons are printed so a person can disagree.
- **No runs without test files.** With only a declaration, `LOOPFAB_TEST_FILES` would be empty and many runners would then run the whole suite, so the host skips both runs and judges from empty results.

## Risks / Trade-offs

- [The agent declares scenarios it could have tested] → Each declaration needs a reason, the reasons are printed under the item, and the review step still sees the change. A per-change cap was considered and left out until there is data.
