## 1. Suites and results

- [x] 1.1 Add the `Benchmarks` service, its fake and `makeGitBenchmarks`; tests cover two appends, no log, concurrent appends and unchanged other refs
- [x] 1.2 Load suites and tasks from `HEAD` and merge configurations; tests cover a valid suite, merging of maps, lists and single values, and every refusal in the spec
- [x] 1.3 Compute versions and missing trials in round order; tests cover an edited task, an added configuration, a changed scorer and a partly stored suite

## 2. Trials

- [x] 2.1 Create and remove the trial repository; tests with real Git cover the replaced `.loopfab/`, the absence of suites, scorers, hidden files and later commits, and an unchanged user repository
- [x] 2.2 Run and judge the check; tests cover hidden files that replace the agent's, a check that passes at the base, one that fails at `files.from`, and a timeout
- [x] 2.3 Run a trial with the workflow, the check and the scorers, and keep its commit and transcripts; tests cover solved, unsolved, unpublished, each kind of pause, and a judge with the unchanged model
- [x] 2.4 Enforce the token limit, quota and failures; tests cover a limit reached in a build, in parallel reviews and in a judge, a turn without usage, quota, a failed VM and an interruption that leaves no temporary folder

## 3. Command

- [x] 3.1 Add `loopfab bench <suite>` with `--plan`, `--report`, `--json`, `--max-tokens` and the DNS and base URL flags; tests cover output and every exit code
- [x] 3.2 Print the comparison; tests cover several scorers, unequal trials, old versions left out and no results

## 4. Docs and checks

- [x] 4.1 Add an example suite with one task to `examples/full`, loaded by `examples.test.ts`, with notes on trial counts, cost, questions and leaked solutions; update the `AGENTS.md` files
- [x] 4.2 Run a real suite in the trial repository: 1 task, 2 configurations, 1 trial, then once more with a low limit; record results and cost
- [x] 4.3 Add the `CHANGELOG.md` entry; `pnpm check` exits 0
