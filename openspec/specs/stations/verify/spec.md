# stations/verify Specification

## Purpose

Verify a built change by running checks the builder cannot see and computing the verdict on the host. This capability starts with the acceptance plan: one named item per scenario the change adds or modifies.

## Requirements

### Requirement: Name each scenario with a token

The verify station SHALL name a scenario `sc:` followed by the first 8 hexadecimal digits of the SHA-256 of its capability, requirement name and scenario name, each trimmed with runs of whitespace collapsed to one space, joined by line feeds.

#### Scenario: Same scenario, different spacing

- **WHEN** two scenarios differ only in leading, trailing or repeated whitespace in their names
- **THEN** they get the same token

#### Scenario: Same title in two requirements

- **WHEN** two requirements of one capability each have a scenario named "No findings"
- **THEN** the two scenarios get different tokens

### Requirement: Plan acceptance from the change's scenarios

The verify station SHALL build an acceptance plan with one item per listed scenario, in the listed order, each carrying its token, capability, requirement, scenario name, operation and text, and a digest `sha256:<hex>` computed over the items sorted by token, so the same scenarios always give the same digest.

#### Scenario: Plan two scenarios

- **WHEN** the spec port lists two scenarios
- **THEN** the plan has two items in that order, each with its token, and a digest

#### Scenario: Reordered scenarios

- **WHEN** the same scenarios are listed in a different order
- **THEN** the digest is unchanged

### Requirement: Refuse a plan with clashing tokens

The verify station SHALL refuse an acceptance plan in which two scenarios get the same token, and the error SHALL list each shared token with the scenarios that share it.

#### Scenario: Duplicate scenario

- **WHEN** the same capability, requirement and scenario name are listed twice
- **THEN** planning fails and the error names the token and both scenarios
