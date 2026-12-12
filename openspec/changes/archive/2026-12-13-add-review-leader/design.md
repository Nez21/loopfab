## Context

`add-review-effort` sizes reviews into tiers. `led` and `large` still run a grouping turn, independent groups with a filter turn each, a conformance turn and, above ten findings, an aggregation turn. Every turn is a fresh read-only VM; no turn resumes another's session.

## Goals / Non-Goals

**Goals:**

- One turn that reads the whole change and tells each shard reviewer what matters.
- Coverage of problems that cross shards.
- One judge turn instead of a filter turn per group plus an aggregation turn, with the same drop rules.
- An overall verdict on the change.

**Non-Goals:**

- Changing `solo` or `solo+`.
- Letting reviewers see each other's findings or talk to each other.
- Letting the verdict change the outcome. The outcome still follows the kept findings.
- Lenses chosen by the model. The lens menu and its triggers are fixed host rules.

## Decisions

- **Fresh turns, not a resumed lead session.** The judge is a fresh turn that gets the lead's shards and briefs as `plan.json`. `agentTurn` gives every turn its own VM and session, and rounds are already independent turns by choice; resuming a session across VMs would need session state the review never stored. The plan file carries what the judge needs from the lead.
- **Lead report.** `/tmp/loopfab-lead.json` holds `{"shards": [{"files": [...], "brief": "..."}]}`. A brief is at most 2000 characters. The turn gets `files.json` (path, status, changed lines) and `diff.patch` of every reviewed file.
- **Shard caps.** At most 6 shards in `led` and 10 in `large`. A shard of two or more files has at most `max(800, ceil(L / cap))` changed lines, so every change can be split. There is no file count limit per shard. An invalid report, a missing report or an agent error falls back to the planned directory groups without briefs and records `grouping: fallback`; the caps don't apply to the fallback.
- **Lenses are groups.** A lens is a group with `lens: tests | contracts`, every reviewed file, no rules, and one round. Lens groups are added to the record with the shards and run once every shard group is done, so their `confirmed.json` holds all shard findings and the usual overlap check drops repeats. `tests` runs when the plan has the `tests` signal; `contracts` runs when there are two or more shards, the fallback included. Lens findings are anchored like any group finding, with every reviewed file in the group.
- **Judge.** After every group and the conformance turn, when any finding is kept, one `review-judge` turn gets `findings.json` with ids `c<n>` and `s<n>`, `diff.patch` and `plan.json`, and writes `/tmp/loopfab-judge.json`: `dropped` (id, path, code, reason), `clusters` in the aggregation format, `verdict` (`correct` or `incorrect`) and `explanation`. The host:
  - accepts drops of code findings with `acceptDrops` and `isProtected` as the filter does, and stores them as each group's `filter`; drops of conformance findings are rejected and counted;
  - removes accepted drops from the clusters, drops clusters left empty, and accepts the rest with `acceptClusters` only when more than ten findings remain;
  - records the verdict.
- **Judge failure.** An agent error or no valid report records the judge as skipped, sets every group's filter to skipped and keeps every finding unclustered. Quota pauses, and a rerun runs only the judge. No kept findings means no judge turn and no verdict.
- **Record.** `GroupProgress` gets `brief` and `lens`; `Grouping` gets `lead`; `Progress` gets `judge: {status, reason?, verdict?, explanation?}`. In `led` and `large`, a group is finished when its rounds are done; the judge sets the filters.
- **What the old design had and this drops.** Separate lead findings are covered by the `contracts` lens, which has the same view of the whole change. A changed-tests lens was always in the menu; conformance stays its own turn as before.

## Risks / Trade-offs

- [The lead turn reads a large diff in `large`] → It gets the diff as a file and the checkout, and only writes shards and briefs.
- [Lenses run after the shards, so a led review takes one more turn of wall time] → The repeats they would add otherwise are worse; lenses are at most two turns.
- [One judge turn sees every finding] → Findings are capped per round and the judge writes ids, not finding text.
