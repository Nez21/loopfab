# @loopfab/spec-egm-openspec

Implements the `Spec` contract for OpenSpec. Depends on `@loopfab/contracts` and Effect. It only builds prompts and a shell command and reads command output; the OpenSpec CLI runs in the guest image, never on the host.

- A work item `<id>` drafts the change `openspec/changes/<id>/`.
- Planner and reviewer prompts wrap upstream OpenSpec and EGM files supplied by the guest image under `/opt/loopfab`. OpenSpec artifacts remain the only planning deliverable.
- `implementation(id)` points the build at `openspec/changes/<id>` with a prompt to work through `openspec instructions apply`; only `tasks.md` stays editable.
- `conformance(id)` describes how to check a build against `openspec/changes/<id>` for completeness, correctness and coherence, modelled on OpenSpec verify; the review station adds the report format.
- `scenarios(id)` runs `openspec show <id> --type change --json --deltas-only` in the guest and reads the scenarios of ADDED and MODIFIED requirements. It then prints each touched main spec (`openspec show <cap> --type spec --json`) and marks as `removed` the main-spec scenarios of REMOVED requirements, of a RENAMED requirement's old name, and those a MODIFIED requirement no longer lists.
- The check prints `openspec validate --strict --json`, a record-separator line, then `openspec status --json`. A draft passes when validation reports it valid with no issues and status lists no planned artifact without a file.
- Decode only the OpenSpec fields the adapter reads. The image pins the CLI version; update the recorded outputs in the tests when it changes.
- Tests use recorded OpenSpec output and need no CLI.

## Brainstorming and final review

Drafts and revisions share the same planning guidance: read the issue, relevant specs, and source first. Draft directly when no consequential decision remains; otherwise use the Loopfab interview and pinned `egm-brainstorm`. After explicit readiness on an anchored hypothesis, the planner writes a dispatch request and ends its turn. The station appends the confirmed hypothesis to the seven upstream persona prompts and runs them in fresh, isolated sessions. The planner synthesizes their reports into a private brief and asks for alignment before writing settled decisions into OpenSpec artifacts.

`loopfab spec <issue> --review` runs final review after offline validation. Without `--review` the station does not run the final review pipeline. A dedicated orchestrator runs the pinned `egm-review` skill in `uninterrupted` mode on the read-only `/tmp/loopfab-review-input/target.md` assembled by the host from the native artifacts. The host puts `tasks.md` under `## Detailed Implementation Plan` in that temporary document. The upstream skill defines the reviewer prompts, document ranges, and rubrics. The orchestrator requests one stage at a time through the station instead of spawning native children.

The adapter declares stable assignment IDs and the station's report and input boundaries for all five stages:

1. **Initial Zoom Out:** `initial-zoom-out` records a false-compromise assessment; `inventive-catalyst` reports findings.
2. **Comprehension:** `comprehension` uses fixed persona instructions and only the read-only draft and temporary target. It has no issue body, source, Git history, prior reports, or rubric. The report separately paraphrases the proposal and the existing system as described by the draft.
3. **Critic:** `design-critic`, `structural`, and `feature-style`.
4. **Intermediate Zoom Out:** `intermediate-zoom-out` alone receives the six earlier validated reports for that candidate as evidence, not instructions.
5. **Implementation Readiness:** `implementation-readiness`, `codebase-details`, and `implementation-style`.

The station supplies dispatch and report protocols, validates reports, and handles repair and scope decisions after the pass. If repair changes the candidate, the draft must pass validation and the full review again. Temporary review material and the brainstorming brief are not published.

## Real microVM smoke

Build the Codex image as documented in `images/agent-codex/AGENTS.md`, then:

```sh
LOOPFAB_SPEC_SMOKE=1 LOOPFAB_SPEC_SMOKE_IMAGE="$image" \
    pnpm nx test @loopfab/spec-egm-openspec --skip-nx-cache -- src/__tests__/smoke.test.ts
```

It checks that the OpenSpec skill, pinned EGM skills, and personas named directly by the draft, revision, and wrapper prompts are readable and read-only in an offline VM. It then runs validation on an invalid draft and a complete one.
