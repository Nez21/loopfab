## Context

`loopfab run` routes stage outcomes between steps and pauses on quota (exit 3) and questions (exit 5). The user asked for approval to be automatic by default, for an opt-in gate per workflow, and for a waiting gate (exit 6) to be handled the same way as questions.

## Goals / Non-Goals

**Goals:** an opt-in gate step that waits for a person, routes `approved` and `rejected`, and passes the rejection reason to a revision.

**Non-Goals:** approving outside `loopfab run`, several approvers, approval timeouts, signed approvals, and gates in the built-in workflows.

## Decisions

- **A gate is a step kind, not a route option.** `{ gate: approval, on }` sits in `steps:` beside stage steps, so the graph stays one map of named steps and a gate can follow any step. Its outcomes are `approved` and `rejected`.
- **The subject is the latest published commit.** The gate approves the newest step record with a commit (spec or build) and records that commit with the decision. A gate with nothing published before it ends the workflow with `stop` and a note; config validation refuses a gate as the start step.
- **Decisions travel through the answers path.** A terminal asks one question, `Approve <branch> at <commit>?`; a non-terminal run pauses with exit 6 and the user reruns with `--answers <file>`. The reply `yes` (trimmed, any case) approves; a blank reply leaves the gate waiting; any other reply rejects. This matches the readiness gate of EGM brainstorming and needs no new flags.
- **Rejection is feedback.** A rejection sets the workflow feedback to the branch, commit and reason, so a following `feedback: true` spec step revises the spec with it. Without a route for `rejected`, the workflow stops (exit 4).
- **Gates are not budgeted.** `maxSteps` keeps meaning stage runs; a gate costs no agent time.

## Risks / Trade-offs

- A reply such as `yes, but rename it` approves only if it is exactly `yes`; otherwise it rejects. The printed instructions say so.
- A rerun with `--answers` when no gate or question is waiting is ignored, as answers already are.
