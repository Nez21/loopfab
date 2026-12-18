## Context

A workflow run record lists its steps with their outcomes, commits and run namespaces. Verify and review steps keep their full records under those namespaces. Everything the packet needs is already recorded.

## Decisions

- **Read, don't store.** The packet is built from the records each time it is printed, so it never goes stale and needs no new state. The loop-failure log is the `## Loop` section, derived from step records.
- **Latest verify and review steps.** Earlier rounds stay in `loopfab status`; the packet shows what the decision is about.
- **Change size from host Git.** `git diff --shortstat <base> <commit>` on the latest build or archive commit. When no step has a commit, the line says so.
- **Workflow runs only.** Single-stage runs already print their result; the packet is for the end of a loop.

## Risks / Trade-offs

- Spec assumptions are not in the packet, because no stage records them yet. A later change can add them once the spec stage writes them.
