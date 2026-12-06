## 1. Config

- [x] 1.1 Add `yaml` to the catalog and `apps/cli`; add `config.ts` with the strict schema and `loadConfig(repository, base)`. Verify with tests for a missing file, a full file, YAML errors, duplicate keys, unknown keys, a wrong version and an oversized file.
- [x] 1.2 Turn the settings flags into overrides and resolve them in preflight with flag > env > config > default. Verify with CLI tests for each source, a missing required setting and a resumed run reading its recorded base.

## 2. Build station

- [x] 2.1 Protect `.loopfab/` as a check input. Verify with build station tests for adding, changing and deleting a config file.

## 3. Wrap up

- [x] 3.1 Update AGENTS.md files and CHANGELOG, validate the change and run `pnpm check`.
