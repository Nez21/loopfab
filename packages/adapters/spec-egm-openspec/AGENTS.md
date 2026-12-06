# @loopfab/spec-egm-openspec

Implements the `Spec` contract for OpenSpec. Depends on `@loopfab/contracts` and Effect. It only builds prompts and a shell command and reads command output; the OpenSpec CLI runs in the guest image, never on the host.

- A work item `<id>` drafts the change `openspec/changes/<id>/`.
- Planner and reviewer prompts wrap upstream OpenSpec and EGM files supplied by the guest image under `/opt/loopfab`. OpenSpec artifacts remain the only planning deliverable.
- `implementation(id)` points the build at `openspec/changes/<id>` with a prompt to work through `openspec instructions apply`; only `tasks.md` stays editable.
- The check prints `openspec validate --strict --json`, a record-separator line, then `openspec status --json`. A draft passes when validation reports it valid with no issues and status lists no planned artifact without a file.
- Decode only the OpenSpec fields the adapter reads. The image pins the CLI version; update the recorded outputs in the tests when it changes.
- Tests use recorded OpenSpec output and need no CLI.

## Real microVM smoke

Build the Codex image as documented in `images/agent-codex/AGENTS.md`, then:

```sh
LOOPFAB_SPEC_SMOKE=1 LOOPFAB_SPEC_SMOKE_IMAGE="$image" \
    pnpm nx test @loopfab/spec-egm-openspec --skip-nx-cache -- src/__tests__/smoke.test.ts
```

It checks that the prompt resources are available read-only in an offline VM, then runs validation on an invalid draft and a complete one.
