# Design: Add run state

## Context

The build station already writes into the user's repository (it fetches the published commit and creates `loopfab/<id>`). Runs need a store that works offline, needs no extra service, and can be pushed or inspected with Git.

## Goals / Non-Goals

- Goals: durable per-run state with compare-and-swap; keep one checkpoint commit reachable; list runs cheaply; history of every save.
- Non-Goals: locking or leases (a second process loses at its first save); garbage collection of old runs; a conformance suite (added with a second adapter).

## Decisions

- **The contract stores files, not a typed record.** A run is `{ status, checkpoint, files }`. The status (`running`, `paused`, `finished`) is all a caller needs to list runs; what a stage keeps (progress, reports, agent session) is files it encodes and decodes itself, so the contract does not grow with every station.
- **Revisions are opaque strings.** `save` takes the revision the caller loaded, or none for a new run, and fails with `RunConflict` when the stored revision differs.
- **One commit per save.** The tree holds `run.json` (`status`, `checkpoint`) and the caller's files under `files/`. The parent is the previous revision, so `git log refs/loopfab/runs/<id>` is the run's history. Author and committer are a fixed `loopfab` identity.
- **Checkpoint on its own ref.** A tree cannot keep a commit reachable, and a second parent would mix the user's history into the run log. `refs/loopfab/checkpoints/<id>` is set or deleted in the same `update-ref --stdin` transaction as the run ref.
- **Hardened host Git.** Hooks off, no system or global config, `LC_ALL=C`, no lazy fetch. File paths are validated as relative, normalized and free of `.`/`..` segments before they reach Git.
- **`run.json` is the only source of status.** `list` reads it for every run with one `for-each-ref` and one `cat-file --batch`. The commit subject `loopfab run <id>: <status>` is for people reading `git log`.

## Risks / Trade-offs

- Run refs are ordinary refs: `git push --mirror` sends them, `git gc` keeps them. That is the point, but users may be surprised; `loopfab status` will show them.
- Files are held in memory. Run files are reports and an agent session (hundreds of KB to a few MB).

## Migration Plan

New refs only; nothing to migrate.
