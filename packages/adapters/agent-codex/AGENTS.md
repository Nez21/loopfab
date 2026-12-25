# @loopfab/agent-codex

Implements the `Agent` contract with the Codex CLI in a caller-owned microVM. Depends on `@loopfab/contracts`, `@loopfab/sandbox`, and Effect. Apps choose this adapter and configure the VM and its host-bound gateway secret.

- Use `Vm` for all guest interaction. Do not run a host Codex process, create a VM, or take the real gateway credential as an adapter option.
- Codex stdout is untrusted protocol input. Never log the prompt, the transcript, or raw causes. Preserve interruption.
- The binding records the `thread.started` id and resumes it with `codex exec resume` on later turns. Sessions live in the VM's `CODEX_HOME`; `save` copies out the thread's single `sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl` file (64 MiB cap) and `restore` writes it back through stdin in a fresh VM. The rollout layout is Codex-internal, so re-run the smoke test when bumping the pinned Codex version.
- `instructions` go to Codex as a `developer_instructions` override on every `exec` and `exec resume`, never as prompt text. The value must be a valid TOML string: Codex takes an unparsable `-c` value literally.
- `SKILLS_DIRECTORY` is where Codex looks for admin skills. The caller mounts skill folders there; it is outside the workspace and `CODEX_HOME`, so they reach neither a candidate nor a saved session. Codex silently drops a skill without frontmatter.
- Codex 0.172.0 also lists the skills in `.agents/skills` and `.codex/skills` at the workspace root, not in subfolders, and follows links there. The CLI's built-in path group `agent-skills` (`apps/cli/src/paths.ts`) keeps builds from changing them. When bumping Codex, run `codex debug prompt-input` in a repository with skills in both folders, a subfolder and a linked folder, and update the group if the list differs.
- Ordinary tests use recorded events and guest command doubles. Real turns belong in the opt-in microVM smoke test.

## Gateway smoke test

Build and cache-load `images/agent-codex/` first. Run from the repository root with `LOOPFAB_CODEX_SMOKE_KEY` supplied securely in the environment. The test makes two real model requests, the second resuming the first.

```sh
LOOPFAB_CODEX_SMOKE=1 \
LOOPFAB_CODEX_SMOKE_IMAGE='loopfab-agent-codex@sha256:…' \
LOOPFAB_CODEX_SMOKE_URL='https://gateway.example/v1' \
LOOPFAB_CODEX_SMOKE_MODEL='model-name' \
pnpm nx test @loopfab/agent-codex --skip-nx-cache -- src/__tests__/smoke.test.ts
```

For a gateway behind a private resolver, set `LOOPFAB_CODEX_SMOKE_DNS` to the nameserver IP and set `LOOPFAB_CODEX_SMOKE_DNS_ALLOW_PRIVATE=1` only if the allowed gateway hostname resolves to a private address.
