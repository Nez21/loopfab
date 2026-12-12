# Spec Delta

## ADDED Requirements

### Requirement: Report only problems the change introduced

The review prompt SHALL tell the reviewer to report a problem only when the change introduced it, it is specific and fixable, the author would fix it once told, it names the code it affects instead of assuming, and the change does not make it on purpose. Each reported finding SHALL carry a `confidence` of `high`, `medium` or `low`. The station SHALL drop a `style` or `documentation` finding that has no accepted rule citation and count it as out of scope.

#### Scenario: Prompt states the criteria

- **WHEN** a group is reviewed
- **THEN** the prompt asks only for problems introduced by the change and says style and documentation findings need a review rule

#### Scenario: Confidence recorded

- **WHEN** the reviewer reports a finding with `confidence: "medium"`
- **THEN** the kept finding carries `confidence: "medium"`

#### Scenario: Style finding without a rule

- **WHEN** the reviewer reports a `style` finding without a rule citation
- **THEN** the finding is dropped and counted as out of scope

#### Scenario: Record from before confidence

- **WHEN** a recorded review has findings without `confidence`
- **THEN** the record still loads

### Requirement: Check rule citations

A reported finding MAY cite a review rule with the rule's `id` and a verbatim `quote` of its text. The station SHALL keep the citation only when the rule is one of the group's rules and the quote matches consecutive lines of the rule text, ignoring surrounding whitespace. Otherwise the station SHALL remove the citation and keep the finding, unless the finding is out of scope.

#### Scenario: Accepted citation

- **GIVEN** a group with the rule `errors` whose text contains "Errors carry context."
- **WHEN** a `style` finding cites `errors` with that quote
- **THEN** the finding is kept with its citation

#### Scenario: Citation that does not hold

- **WHEN** a `bug` finding cites a rule outside its group, or a quote that is not in the rule text
- **THEN** the finding is kept without a citation

### Requirement: Limit what the filter may drop

The filter prompt SHALL allow a drop only when the quoted code shows directly, without a chain of assumptions, that the finding is wrong. It SHALL forbid drops of findings about concurrency, resource safety, or a change in behaviour or compatibility.

#### Scenario: Prompt limits drops

- **WHEN** a filter turn runs
- **THEN** its prompt asks for a direct disproof and forbids drops of concurrency, resource safety and behaviour or compatibility findings

## MODIFIED Requirements

### Requirement: Anchor and deduplicate findings

The station SHALL keep a finding only when its quoted code matches consecutive lines of the head file that overlap a changed line of a file in its group, and SHALL drop a finding whose path, category and line range overlap a kept finding. When the quote does not anchor in the file the finding names, but anchors in exactly one other file of its group, the station SHALL move the finding to that file.

#### Scenario: Anchored finding

- **WHEN** a finding quotes lines that include an added line of its file
- **THEN** it is kept with the start and end line of the quote

#### Scenario: Unanchored finding

- **WHEN** the quote is not in the head file of any file in the group, touches only unchanged lines, or anchors in two or more other files of the group
- **THEN** the finding is dropped and counted as unanchored

#### Scenario: Finding names the wrong file

- **WHEN** a finding names `src/a.ts` but its quote anchors only in `src/b.ts` of the same group
- **THEN** it is kept under `src/b.ts` with the quote's lines

#### Scenario: Duplicate finding

- **WHEN** two findings name the same file and category with overlapping lines
- **THEN** only the first is kept
