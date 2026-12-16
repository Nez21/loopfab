## 1. Station

- [ ] 1.1 Intake: accept `.loopfab-verify/not-testable.md` as a new regular file next to the test files, return its content, and accept a candidate that adds only it
- [ ] 1.2 Parse the declaration against the plan: one `- [sc:xxxxxxxx] reason` per line, known tokens, no repeats, non-empty reasons; reject the candidate otherwise
- [ ] 1.3 Verdict `not-testable` with the reason as its message; a head case wins; no repair; outcome rules unchanged
- [ ] 1.4 Skip base and head runs when there are no test files
- [ ] 1.5 Prompt: explain when and how to declare a scenario not testable
- [ ] 1.6 Record the declarations with the frozen tests and reuse them on a rerun
- [ ] 1.7 Tests for intake, parsing, verdicts, the prompt, runs without files and frozen reruns

## 2. CLI

- [ ] 2.1 `loopfab verify` and `loopfab status` print the reason under a `not-testable` item
- [ ] 2.2 CHANGELOG entry
