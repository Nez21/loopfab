# Spec Delta

## ADDED Requirements

### Requirement: Find skills the caller mounts

The adapter SHALL name one absolute guest folder where Codex finds skills. When the caller mounts skill folders there, Codex SHALL offer them on first and resumed turns although the workspace is untrusted and user configuration is ignored. The adapter SHALL NOT write to that folder.

#### Scenario: Mounted skill on a resumed turn

- **GIVEN** a VM with a skill mounted read-only in that folder, whose text holds a code word that is not in its description
- **WHEN** a first turn and a resumed turn in a new VM each ask for the code word of that skill
- **THEN** both answers hold the code word
