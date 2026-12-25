# Design

## Context

`loadInstructions` in `apps/cli/src/instructions.ts` reads `.loopfab/stages/` at the base commit, and its result reaches `agentSettings` and `agentAccess` for each stage. Four places create an agent VM, and each spreads `input.agentVm` and sets its own `mounts`: `openSession` and the report turn in `packages/attempt`, and the orchestrator and reviewer in the spec station.

A probe of the pinned image (`codex debug prompt-input`, Codex 0.172.0, `/work` untrusted) showed which folders Codex lists skills from:

- `/etc/codex/skills`, `~/.agents/skills` and its own bundled skills;
- `/work/.agents/skills` and `/work/.codex/skills`, although the project is untrusted;
- a skill without frontmatter is left out without a message, and two skills with one name are both listed.

## Goals / Non-Goals

**Goals:**

- The same skill folders that other tools use, with no loopfab format.
- One mount per agent VM, whatever the number of skills.

**Non-Goals:**

- Telling the agent when to use a skill. Codex lists name and description; stage instructions can ask for one by name.
- Removing the skills Codex finds by itself.

## Decisions

- **Mount at `/etc/codex/skills`.** It is outside the workspace and `CODEX_HOME`, so skills cannot end up in a candidate or a saved session. Writing the files through `bindAgent` would need no mount, but the agent could then edit them. `agent-codex` exports the path, so only the adapter knows it.
- **`agentMounts` on `AttemptInput`.** The four places add it to their own mounts. Allowing `mounts` in `agentVm` would be silently overwritten by the spread wherever a place is missed, and check VMs copy fields from `agentVm`.
- **The host merges shared and stage skills into one folder.** Two mounts would list both skills of the same name. Replacing the whole folder avoids a skill made of two halves.
- **Files come from Git blobs into a temporary folder.** The folder belongs to the scope of the stage run and is removed with it. A checkout would run filters and need the worktree.
- **Validate everything, also for stages that do not run.** The base is either valid or not, as for stage instructions.
- **`name` must equal the folder.** The folder decides which skill a stage replaces and Codex shows `name`, so a mismatch would replace a different skill from the one shown.
- **Share the tree listing with `instructions.ts`.** Both list a folder at a commit and refuse entries that are not regular files.

## Risks / Trade-offs

- [A candidate can add `.agents/skills` or `.codex/skills`, and reviewers with the candidate as workspace will be offered them] → This is already so today. The example config shows both folders under protected paths; turning them off is a separate change.
- [A skill in both `.agents/skills` and `.loopfab/skills` is listed twice] → The documentation says to keep each skill in one place.
- [microsandbox may not mount on a path the image lacks] → The first task checks it with the real image. If it fails, the image creates the folder and its digest changes.
- [Every skill adds a line to every turn] → Stage folders keep the list short, and `loopfab stats` shows the tokens.
