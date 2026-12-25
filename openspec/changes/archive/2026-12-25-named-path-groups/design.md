# Design

## Context

The CLI turns `build.protected` into the build station's `PathRules`; the station matches them with Node's `path.posix.matchesGlob` and ends a match as `gate-changed`. An offline probe of Codex 0.172.0 (`codex debug prompt-input` at the root of a repository) listed the skills in `.agents/skills/` and `.codex/skills/` at the root, not in subfolders, and followed symbolic links at `.agents` and `.codex/skills`.

## Goals / Non-Goals

**Goals:**

- Name a set of paths once and use it in several settings.
- Protect the workspace skill folders by default, through that same mechanism.

**Non-Goals:**

- References in other settings (`review.include`, `dependencies.key`, gates). Gates add theirs with the path-conditional gate change.
- Hiding skills that the base commit already has.

## Decisions

- **Resolve references while decoding the config**, as for `extends`. Everything after it sees plain globs, and the station does not know about groups.
- **A reference is an entry that starts with `@` and has no `/`.** `@types/**` stays a glob.
- **Groups do not refer to other groups.** This avoids cycles; a short list can be repeated.
- **`agent-skills` is always added to the protected paths.** If it were only the default of `build.protected`, setting that list for another reason would silently drop it. Replacing the group is the one way to change it.
- **`.loopfab/` stays fixed in the station.** A build that could edit it could change its own rules.
- **`folder/` matches the folder and everything in it.** Node's `**` skips names that start with a dot, so `.agents/skills/**` would miss `.agents/skills/.x/SKILL.md`. Changing `**` itself would change the meaning of existing configs.
- **The group also lists `.agents` and `.codex` as exact paths.** Git lists only files and links, so this catches a link without touching other files in a real folder.

## Risks / Trade-offs

- [The base already links a skill folder to another folder] → the built-in group does not cover the target. The example config shows how to add it to the group.
- [A replaced group drops the built-in entries] → the example repeats them, and says so.
- [A later Codex version reads other folders] → the adapter's `AGENTS.md` describes the probe to repeat on a version bump.
