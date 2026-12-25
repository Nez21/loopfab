# Design

## Context

`nextStep` in `workflow-run.ts` picks the next step from the record alone. Gates approve the latest published commit and pause the run. `decodeConfig` already resolves `extends` and the `@name` groups of `build.protected`, and collects every workflow problem. Gates and archive steps do not count against `maxSteps`.

## Goals / Non-Goals

**Goals:**

- Ask a person only about changes that need one.
- Find workflow mistakes before a run.

**Non-Goals:**

- Conditions other than paths, or conditions on stage steps.
- Checking instruction files, skills or review rules in `workflow check`.
- Replacing `dependencies.changes: approve`.

## Decisions

- **Compare with the workflow base, not the previous step.** A later fix must not hide a change that an earlier build made. A gate reached again asks again, because the commit is new.
- **List files with renames off**, so moving a file out of a guarded folder shows the old path.
- **`skipped` follows the `approved` route and cannot be routed.** The gate had nothing to ask. A separate route would add a branch to every conditional gate.
- **Store the matching files in the gate's step record** when the gate is reached. A resumed run then asks the same question, and `status` and `evidence` can show the files.
- **Export the matcher from the build station.** `folder/` and globs then mean the same in gates and in `build.protected`.
- **Keep the implicit dependency approval.** It is the default and protects the built-in workflows, which have no gate. A repository that wants an explicit gate can set `dependencies.changes: allow` and list the lockfile in `when.paths`.
- **Refuse stage-free loops** instead of counting gates in `maxSteps`, which would change the budget of existing workflows. A gate without `when` waits for a person, so it cannot loop on its own.
- **The tools read the worktree.** Their use is before a commit. The note about `HEAD` covers the difference from a run.
- **Warnings do not change the exit code.** The acceptance command can come from a flag, and an unreachable step does no harm.
- **Protected overlap is found by comparing entries** after groups are resolved, plus anything under `.loopfab/`. Deciding whether two different globs overlap is not worth the code.

## Risks / Trade-offs

- [A path that is both protected and gated never reaches the gate, since the build ends `gate-changed`] → `workflow check` warns, and the example explains the choice between the two.
- [A gate placed before the build sees only the spec commit] → the example puts the conditional gate after the review.
