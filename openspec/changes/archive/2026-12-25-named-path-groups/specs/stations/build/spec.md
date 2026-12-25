# Build Station Specification Delta

## ADDED Requirements

### Requirement: Match whole folders in path rules

A path rule that ends in `/` SHALL match every path in that folder at any depth, including names that start with a dot, and a file or symbolic link at the folder's own path. Other path rules SHALL keep their meaning.

#### Scenario: Hidden file in a protected folder

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** the candidate adds `.agents/skills/.x/SKILL.md`
- **THEN** the outcome is `gate-changed` naming that path and no check runs

#### Scenario: The folder becomes a link

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** the candidate adds `.agents/skills` as a symbolic link
- **THEN** the outcome is `gate-changed` naming `.agents/skills` and no check runs

#### Scenario: Similar name

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** a candidate that adds `.agents/skills-notes.md` passes its check
- **THEN** the outcome is `published`
