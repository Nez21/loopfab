# Tasks

## 1. Adapter package

- [x] 1.1 Scaffold `@loopfab/agent-codex` as a private `type:adapter` workspace package with a source export, package guidance, and only the existing Effect, contracts, and sandbox runtime dependencies. Verify frozen workspace installation and package resolution.

## 2. One Codex turn

- [x] 2.1 Implement the bounded JSONL framer and outcome reducer. Replay sanitized pinned-CLI success, quota and other failure recordings; cover split UTF-8 and records, stderr interleaving, final lines without a newline, over-limit and malformed records, misleading quota text, conflicting terminal records, and absent or nonzero exits with the focused parser tests.
- [x] 2.2 Bind `Agent` to a caller-owned `Vm`; pass trusted provider settings, deliver the prompt via stdin and EOF, and enforce the scoped deadline. Test through `Agent.run` with a deterministic guest command double for exact prompt transport, cancellation during execution, timeout during stalled I/O, one invocation, sanitized failure, and continued VM use. Verify package tests and typecheck.

## 3. Codex base image

- [x] 3.1 Add `images/agent-codex/` sources and local build/cache-load instructions. Run the documented build, boot the emitted digest in microsandbox with pulls and network disabled, and check the CLI pin, non-root UID, writable guest home and `/work`, and workspace tool availability. Document compatibility for user-supplied images without editing the root README.

## 4. Integration

- [x] 4.1 Add and run an opt-in smoke test using the locally built image by digest, a prepared checkout, and a real allowlisted HTTPS gateway with a host-bound credential. Assert the turn produces the requested file in `/work`, its contents match, the candidate MCP startup marker stays absent, the credential is not exposed, and the VM tears down with the caller's scope. Ordinary package tests must run without KVM or network.
- [x] 4.2 Run `openspec validate add-agent-codex --strict` and `pnpm check`; report the targeted package and opt-in smoke results separately.
