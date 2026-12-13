## 1. Station

- [x] 1.1 Decode `tags` and `description` in rule frontmatter and add them to `ReviewRule`. Verify with rule loading tests for tags, description, unknown tag, duplicate tag and a long description.
- [x] 1.2 Add the `security` and `performance` lenses, run lenses on signals or tagged matching rules, and give lenses their tagged rules. Verify with station tests for each trigger and for lens rule inputs.
- [x] 1.3 Give the lead `rules.json`, accept rule attachments for shards and running lenses, and ignore unknown, unmatched or non-running attachments. Verify with acceptance unit tests and a station test.

## 2. CLI

- [x] 2.1 Print rule tags in the preview and group rules in the status, and document `tags` and `description` in `examples/`. Verify with CLI and examples tests.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md and CHANGELOG, run `pnpm check`, archive.
