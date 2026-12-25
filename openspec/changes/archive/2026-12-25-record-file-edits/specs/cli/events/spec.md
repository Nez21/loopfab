## ADDED Requirements

### Requirement: Report file edits

The CLI SHALL emit `agent.files.changed` for each finished file edit of an agent, with `itemId`, `changes` (each a `path` and a `kind` of `add`, `update` or `delete`) and an `outcome` of `applied` or `failed`. Human output SHALL show one `~ <kind> <path>` line per file and append ` (failed)` to each line of an edit that was not applied.

#### Scenario: Two files in one edit

- **WHEN** an agent adds `/work/a.js` and updates `/work/b.js` in one edit
- **THEN** human output shows `~ add /work/a.js` and `~ update /work/b.js`
