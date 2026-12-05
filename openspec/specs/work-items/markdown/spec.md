# work-items/markdown Specification

## Purpose

Turns a local issue document into a stable work item identifier and a Markdown body for downstream stages.

## Requirements

### Requirement: Decode an issue document

Given Markdown text and its filename, the decoder SHALL return a work item containing its ID and Markdown body without reading the filesystem. A leading frontmatter block delimited by `---` lines MAY supply one plain, unquoted `id` field. The decoder SHALL remove the block and otherwise preserve the body verbatim. It SHALL accept both LF and CRLF.

#### Scenario: Explicit ID takes precedence

- **GIVEN** `rename-later.md` starts with a frontmatter block containing `id: fix-widget`
- **WHEN** the document is decoded
- **THEN** the ID is `fix-widget` and the body is the unchanged text after the closing delimiter line

#### Scenario: Filename supplies the ID

- **GIVEN** `Fix the Widget.MD` has no frontmatter
- **WHEN** the document is decoded
- **THEN** the ID is `fix-the-widget` and the body is the entire document

#### Scenario: Empty frontmatter has no override

- **GIVEN** `fix-widget.md` starts with an empty frontmatter block
- **WHEN** the document is decoded
- **THEN** the ID is `fix-widget` and the frontmatter is not part of the body

### Requirement: Reject invalid work items

IDs SHALL consist of lowercase ASCII letters and digits separated by single hyphens. An invalid explicit ID SHALL fail without falling back to the filename. An unclosed or malformed frontmatter block, unsupported or duplicate keys, an empty derived ID, or a body containing only whitespace SHALL return a typed work-item error.

#### Scenario: Invalid explicit ID is not replaced

- **GIVEN** `fix-widget.md` has `id: ../other` in its frontmatter
- **WHEN** the document is decoded
- **THEN** decoding fails with an invalid-ID error rather than returning `fix-widget`

#### Scenario: Unclosed frontmatter

- **WHEN** a document begins with the frontmatter opener but never closes it
- **THEN** decoding fails with an invalid-frontmatter error

#### Scenario: Filename has no usable ID

- **WHEN** `!!!.md` is decoded without an explicit ID
- **THEN** decoding fails with an invalid-ID error

#### Scenario: Body is missing

- **WHEN** there is no non-whitespace content after a valid frontmatter block
- **THEN** decoding fails with an empty-body error
