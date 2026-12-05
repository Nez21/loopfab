# Design: protect check tests

## Context

The station already rejects candidates that add, delete or modify manifests, lockfiles, TypeScript and lint configuration, and `*.config.*` files. Tests are the rest of what the check trusts.

## Goals / Non-Goals

- Goal: a passing check means the base's tests passed unchanged against the candidate.
- Non-goal: judging whether new tests are meaningful. New tests can only add failures, so they are allowed.

## Decisions

- A path is a test when a directory segment is `__tests__`, `test` or `tests`, or its file name matches `*.test.*`, `*.spec.*`, `*_test.*`, `*-test.*`, `*_spec.*` or `test_*` / `test-*`. The rule is name-based and language-neutral.
- Only paths present in the base are protected as tests. Workspace configuration files stay protected for additions too, like the other protected inputs.

## Risks / Trade-offs

- Fixtures under a `test/` directory are protected too, so a change that needs a new fixture value in an existing file ends as `gate-changed`. That errs on the side of a person reviewing it.
- Tests outside these naming rules are not protected.

## Migration Plan

None.
