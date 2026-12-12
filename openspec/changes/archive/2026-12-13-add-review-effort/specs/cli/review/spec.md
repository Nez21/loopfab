## ADDED Requirements

### Requirement: Choose the review effort

`loopfab review` SHALL take `--effort auto|solo|led`, falling back to `review.effort` in `.loopfab/config.yaml` and then `auto`, and SHALL read sensitive globs from `review.sensitive`. Workflow review steps SHALL use the configured effort. The preview SHALL print the tier, the changed lines, files and areas it came from and the risk signals, and the review output SHALL name the tier.

#### Scenario: Preview shows the tier

- **WHEN** the user previews a review of a two-file change in one area
- **THEN** the preview prints `effort: solo` with the line, file and area counts

#### Scenario: Forced effort

- **WHEN** the user runs `loopfab review <id> --effort led` on a small change
- **THEN** the review runs at the `led` tier and the output says so

#### Scenario: Invalid effort

- **WHEN** `review.effort` is not `auto`, `solo` or `led`
- **THEN** the CLI exits 2 before any VM starts
