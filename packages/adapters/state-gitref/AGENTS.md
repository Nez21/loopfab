# @loopfab/state-gitref

Implements the `RunState`, `Telemetry`, `Scores`, `Benchmarks` and `Transcripts` contracts with Git refs in the user's repository. Depends on `@loopfab/contracts` and Effect, and runs host `git`. Apps choose this adapter and pass the repository path.

- `makeGitRunState(repository, stage)` keeps each stage's runs apart. Each save is a commit on `refs/loopfab/runs/<stage>/<id>` whose parent is the previous save. Its tree holds `run.json` (`status`, `checkpoint`) and the caller's files under `files/`.
- `refs/loopfab/checkpoints/<stage>/<id>` keeps the checkpoint commit reachable. It is set or deleted in the same `update-ref --stdin` transaction as the run ref.
- `makeGitTelemetry(repository)` appends one commit per entry on `refs/loopfab/telemetry/<id>`, whose tree holds `telemetry.jsonl`. A lost compare-and-swap is retried up to 5 times. These refs are outside `refs/loopfab/runs/`, so run listings never see them.
- `makeGitScores(repository)` keeps `scores.jsonl` on `refs/loopfab/scores/<id>` in the same way, and `makeGitBenchmarks(repository)` keeps `results.jsonl` on `refs/loopfab/benchmarks/<suite>`; all three use `makeLog` in `log.ts`.
- `makeGitTranscripts(repository)` adds one numbered file and one commit per transcript on `refs/loopfab/transcripts/<id>`. All of them append through `appendCommit` in `append.ts`.
- Run host Git through `src/git.ts` only: hooks, system and global config are off, and the author is a fixed `loopfab` identity.
- Validate ids, file paths and revisions before writing. Refuse to load a run tree with anything besides `run.json` and regular files under `files/`.
- Tests use temporary repositories and need no network.
