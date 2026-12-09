# Changelog

## Unreleased

- `loopfab spec`, `build`, `review`, and `run` stream agent activity and lifecycle events as they happen. Use `--json` for JSON Lines, including committed run and checkpoint refs. Rerun instructions preserve the original arguments in a JSON vector and use POSIX shell quoting when the arguments can be shown exactly. Output follows stream backpressure, and closing the pipe interrupts the command and runs cleanup.
- `loopfab build <issue.md> --check <command>` runs one Codex build turn in a microVM against any Responses API endpoint and publishes `loopfab/build/<id>` when the check passes in a fresh offline VM.
- A failed check gets up to `--max-repairs` repair turns in the same agent session.
- Builds may change existing tests; `loopfab build` and `loopfab status` list the changed tests and review steps check them for weakened assertions. Every build candidate is kept at `refs/loopfab/candidates/build/<id>/<commit>`, and runs that end without publishing print the last one.
- Runs are recorded under `refs/loopfab/runs/<stage>/<id>`: rerunning `loopfab build` on the same issue continues a run paused by quota or interrupted, and `loopfab status [id]` shows recorded runs.
- `loopfab spec <issue.md>` drafts a native OpenSpec change and publishes it on `loopfab/spec/<id>` after offline validation. When brainstorming is needed, it pauses for readiness and alignment. Questions are asked on a terminal, or printed with exit code 5 for a rerun with `--answers <file>`. Publication does not approve, apply, or archive the change.
- Bare `loopfab spec <issue.md> --review` opts into the five-stage final EGM review. Reruns retain the recorded choice. `loopfab status <id>` shows planning progress, pending questions, and any final review progress and summaries by candidate.
- `.loopfab/config.yaml` in the repository sets the model, images, check command, timeouts and limits; flags and environment variables override it. A build candidate that touches `.loopfab/` ends as `gate-changed`.
- `loopfab build <source> --feedback <file>` builds again on the published `loopfab/build/<id>` with review findings or other feedback, and moves the branch when the check passes.
- `loopfab build openspec/changes/<id>` builds a merged spec change by working through its tasks; only `tasks.md` in the change folder may change.
- `loopfab run <workflow> <issue.md>` runs a workflow of spec and build steps routed by outcome. The built-in `feature` workflow drafts a spec, builds it, and revises the spec when the build check keeps failing; `fix` only builds. `workflows:` in `.loopfab/config.yaml` defines or replaces workflows.
- Workflows end by archiving the built spec change (`tool: archive`): `openspec archive` runs in an offline microVM and the archive commit lands on `loopfab/build/<id>`, so one merge brings the code and the updated specs.
- Workflows can review the build (`stage: review`) and send findings back to a build step with `feedback: true`, which revises the published build. The built-in `feature` and `fix` workflows now review before archiving.
- `agent.cpus`/`agent.memoryMib` and `build.check.cpus`/`build.check.memoryMib` in `.loopfab/config.yaml` size the agent, reviewer and build check VMs.
- Workflows can pause at an approval gate (`gate: approval`) until you approve the published spec or build with `yes`, or reject it with reasons that feed a spec revision.
- When a review keeps more than ten findings, `loopfab review` groups them into clusters with a shared cause and fix, flags clusters that conflict with the spec change, and sends the clusters to the fix build. Every finding stays listed under its cluster; if the clusters don't account for every finding, the plain list is shown instead.
- `loopfab review` and workflow review steps check a build against its OpenSpec change for completeness, correctness and coherence, and report those findings next to the code findings; they go to the fix build as feedback.
- `loopfab review` filters findings the code disproves before reporting them; the host checks the quoted evidence, and `loopfab status` lists dropped findings with their reason.
- `loopfab review <id>` reviews a published build with the agent in read-only microVMs and prints findings anchored to changed lines; it exits 4 when findings remain and pauses on quota. `--rounds` or `review.rounds` sets the review rounds per group (default 2), and `loopfab status` shows review runs.
- `loopfab review <id> --preview` shows which files of a published build would be reviewed or skipped and why, the matching rules from `.loopfab/review/rules/`, and the file groups. `review:` in `.loopfab/config.yaml` sets `include`, `exclude` and `maxFileLines`.
