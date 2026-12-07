## 1. Station

- [x] 1.1 Check filter evidence and protection in pure functions. Verify with unit tests: matching quote, quote not in the file, unknown path, unknown or duplicate index, protected severity and category.
- [x] 1.2 Run one filter turn per group with findings, record it, and exclude dropped findings from the summary. Verify with fake-sandbox tests: drop accepted, drop rejected, no findings means no filter turn, filter report missing keeps findings, quota during the filter then resume runs only the filter, all findings dropped is clean, an old record without filters resumes (the quota-in-filter test resumes exactly that record shape).

## 2. CLI

- [x] 2.1 Print the dropped count in `loopfab review` and the dropped findings in `loopfab status`. Verify with CLI tests.

## 3. Smoke and wrap up

- [x] 3.1 Extend the review station smoke with a filter turn that drops one finding with real evidence.
- [x] 3.2 Update AGENTS.md, CHANGELOG and examples if needed, validate, run `pnpm check`.
