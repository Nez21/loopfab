# Spec Delta

## ADDED Requirements

### Requirement: Configure review selection

`.loopfab/config.yaml` SHALL accept `review.include` and `review.exclude` as lists of path globs and `review.maxFileLines` as a positive integer, read from the base commit like every other setting, and SHALL pass them to the review plan. Without them no extra files are included or excluded and the file limit is 1500 changed lines.

#### Scenario: Exclude generated code

- **WHEN** `review.exclude` lists `src/generated/**`
- **THEN** files under `src/generated/` are skipped as `excluded`
