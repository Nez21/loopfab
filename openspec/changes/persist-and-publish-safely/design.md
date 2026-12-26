# Design

## Context

- Reproduced on the current code: a saved run that cannot be loaded, the quoted name of a non-ASCII test file, and the refused index update in a SHA-256 repository. Found by reading: the order of the checks in the build intake, the unfiltered commit used for the dependency fetch, and the two branch updates of the archive station.
- `git add --all` already leaves out ignored files, so an ignored addition reaches a candidate only when the agent changes a `.gitignore` file. That is rare, but the result is then a stopped build or an approval request about files under `node_modules/`.
- The workflow reads the branch it archives from the last recorded build commit. After a first branch update without a recorded step, a rerun expects the old commit and ends `branch-conflict` every time.

## Goals / Non-Goals

**Goals:**

- What is judged, checked and published is the same tree.
- A step that fails before it publishes can run again.

**Non-Goals:**

- Recovering from a process that is killed after the branch was moved and before the workflow record was saved. This gap is short, and exists for builds too.
- Agent sessions over 64 MiB. The Codex adapter refuses to save them, as before.
- Reducing the space that repeated saves of a large session take in the repository.

## Decisions

- **Filter first, then judge.** `validateCandidate` computes the ignored additions before the loop over added paths. The files that the filter needs come only from the base, so the agent cannot influence it.
- **Fetch dependencies for a commit of the filtered tree.** The fetch VM checks out a commit that a branch of the scratch repository names, so the build station creates a snapshot commit of the filtered tree under a scratch ref. The kept candidate and the checkpoint stay the agent's own commit.
- **Read sizes from the tree.** `ls-tree -l` gives the size of each file, and the output limit of `cat-file --batch` becomes their sum plus the headers. Raising the fixed limit would only move the problem, and refusing large saves would lose a run that can be continued. Other Git calls keep the 64 MiB limit.
- **Split `publishTree`.** Its second half, which transfers a commit and moves a branch, becomes `publishCommit`. The archive station creates both commits in its scratch repository and calls `publishCommit` once. One update also means one `published` event instead of two.
- **The commits stay as they are.** The build branch still gets the archive commit and the tests commit on top of it, with the same messages.
- **Use `ls-tree -z` and a null ID of the right length.** The length comes from the commit ID, as the build intake already does.

## Risks / Trade-offs

- A candidate that adds an ignored file under `.loopfab/` is no longer stopped → the file is not checked and not published, so it has no effect.
- Loading a run needs memory for all its files → this was already so below the limit.
- Tools that read `published` events see one event fewer per archive with tests → the changelog says so.
