## Context

Build steps of the `feature` workflow implement `openspec/changes/<id>/` on the spec commit and may only tick `tasks.md`. Archiving merges the change's deltas into `openspec/specs/` and moves the folder under `openspec/changes/archive/`. OpenSpec 2.2.0's `openspec archive --yes` continues past unfinished tasks, and validates the change before writing.

## Goals / Non-Goals

**Goals:**

- Archive with no agent, offline, from the published build commit.
- Keep code and specs on one branch.
- Keep the station framework-neutral: the adapter supplies the command and the allowed paths.

**Non-Goals:**

- Reviewing whether the code matches the spec (that is code review, M4).
- Accepting a change folder as the input of `loopfab run`; an issue-only `fix` has nothing to archive and records `skipped`.
- A run record for the archive station: the step is one command and a rerun repeats it.

## Decisions

- **Port shape.** `Spec.archive(id)` returns `{ directory, command, paths }`. The station skips when the base has no `directory`, fails when the command exits non-zero or times out (`archive-failed` with the output), and rejects the result (`invalid-candidate`) when it changed a path outside `paths`, left `directory` in place, or holds a mode other than file, executable or symlink.
- **Where it runs.** A fresh VM from the agent image (it carries the OpenSpec CLI), no network, no secrets, the build commit cloned to `/work`. The result leaves as a bundle like any candidate.
- **Publishing.** The archive commit's parent is the build commit; the build branch moves from that commit to it with compare-and-swap, so a branch moved by someone else is `branch-conflict`.
- **OpenSpec command.** `openspec instructions apply --change <id> --json` gives task progress; remaining tasks fail the command with a message naming the count. Then `openspec archive <id> --yes` and `openspec validate --specs --strict`, so a merged spec that no longer validates fails the step.
- **Workflow step.** `{ tool: archive, on }`. With no published build in the workflow the step stops with a note, like a gate with nothing to approve. Tool steps are not stage runs and do not count against `maxSteps`. The step's record keeps the branch and commit.
- **Timeout.** Fixed at 300 seconds; it is not a setting until someone needs one.

## Risks / Trade-offs

- A crash after the branch moved but before the workflow saved makes the rerun end `branch-conflict` → the user can see the archive commit on the branch and delete the run record.
- Archive folder names use the VM's date → acceptable; it matches the date of the run.

## Migration Plan

None. Workflows without `tool` steps behave as before; the built-ins gain an archive step.
