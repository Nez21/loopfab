## Context

The spec stage publishes one change folder per work item. The build stage takes a `WorkItem` whose body is the agent's first prompt and protects manifests, lockfiles and existing tests from the agent.

## Goals / Non-Goals

**Goals:**

- Build a merged spec change without writing an issue file.
- Keep the spec fixed while it is implemented, apart from progress tracking.

**Non-Goals:**

- Archiving the change or merging its spec deltas; the user does that after reviewing the build branch.
- Requiring every task to be ticked before publishing; the check command stays the only gate.
- Building a change that is not committed at `HEAD`.

## Decisions

- **The adapter owns the folder layout.** `Spec.implementation(id)` returns `{directory, prompt, editable}`. The CLI resolves the given folder against the repository and refuses unless it equals the adapter's directory for the folder's name. Alternative: a `--change <id>` flag; a path is what users have in hand after merging and tab-completes.
- **The work item body is the adapter's prompt.** The run ID is the folder name, and the recorded issue digest covers the prompt. Resume uses the recorded base, so the folder contents cannot change under a run.
- **The station gets a generic fixed folder.** `BuildInput.fixed: Option<{directory, editable}>` keeps the station unaware of OpenSpec. Paths inside the directory other than the listed editable files are protected for additions, changes and deletions, and report `gate-changed` like other protected inputs.
- **The prompt points at the change, not its contents.** The agent reads the folder and may run `openspec instructions apply --change <id>`, which the image already ships. This keeps prompts small and lets OpenSpec's own apply guidance evolve.
- **Shared namespace.** Change builds publish `loopfab/build/<id>` and record under `refs/loopfab/runs/build/<id>`, like issue builds; an issue and a change with the same ID collide and the existing-branch check refuses the second.

## Risks / Trade-offs

- [The agent edits tests the spec asked for under a protected path] → New tests stay allowed; only existing tests are protected, as before.
- [A change folder without `tasks.md`] → The adapter still lists `tasks.md` as editable; the agent has nothing to tick, and the check decides.
