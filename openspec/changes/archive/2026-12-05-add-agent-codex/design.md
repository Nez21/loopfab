# Design

## Context

`Agent.run` accepts only a prompt. The caller already owns a scoped `Vm` and prepares its `/work` checkout using `sandbox/workspace`. `Vm.execStreamWithStdin` yields scoped command events and supports writing stdin before sending EOF; unlike buffered `exec`, it does not enforce a command timeout. The sandbox, not an adapter, owns gateway egress and host-bound credential substitution.

## Goals / Non-Goals

- Keep Codex CLI configuration and wire parsing private to the adapter.
- Bind a Layer to a prepared VM without requiring a new sandbox service, spawning a host process, or changing the provider-neutral contract.
- Treat the microVM as the isolation boundary. Candidate changes stay there; detecting, checking, and importing them belong to later changes.

## Decisions

### Bind the VM and trusted provider settings at Layer construction

Expose a Layer factory taking a `Vm` and trusted options for the HTTPS Responses API base URL (including its API path), model, and the name of the sandbox secret environment variable. The caller must bind that name to the allowed gateway host when creating the VM. No arbitrary command, raw environment map, raw Codex overrides, or credential value crosses this API. Image selection, preflight, `/source` mounting, cloning, scope ownership, and any DNS settings remain outside it. A Layer that creates the VM itself would duplicate the station's lifecycle and make the post-turn workspace harder to use.

### Invoke the pinned CLI directly and keep the project untrusted

Use `codex exec --json --ephemeral --ignore-user-config --ignore-rules` in `/work` with `-` as the prompt argument. Send the prompt through stdin and send EOF; consume stdout concurrently with prompt delivery in the same command scope so that neither pipe can block the other. Pass settings as separate arguments with safely encoded `-c` overrides for a named Responses provider (`base_url`, `env_key`, `wire_api`), explicit model, and `/work` marked untrusted. Do not grant project trust. Run noninteractively inside the microVM without relying on Codex's nested sandbox; the VM already bounds the guest, mounts and network. Do not pass the host user config or author a runtime config from candidate files. Test the project trust boundary in the real CLI smoke, rather than relying only on argument assertions.

### Scope one invocation and apply a deadline to the whole operation

Use one nested command scope per `Agent.run`, under a five-minute default deadline with a caller-supplied finite positive override. Include command startup, stdin delivery and EOF, and the event stream through exit. Timeout and runtime failure become a fresh `AgentError` without the original cause; external interruption remains interruption. Closing the command scope kills an unfinished process without closing the caller's VM. Do not re-invoke Codex. Set the gateway provider's `request_max_retries` and `stream_max_retries` to zero so CLI transport recovery stays bounded too; still keep the adapter deadline because the disconnect spike observed Codex stalling despite those settings.

### Reduce a bounded JSONL stream to one result

Frame stdout by newline at the byte level, allow CRLF and an optional final newline, and decode complete lines as UTF-8. Cap a pending stdout record at 1 MiB; reject malformed JSON or UTF-8, over-limit records, and malformed known terminal records. Ignore stderr, never accumulate the transcript, and require a JSON object with a string event `type` before ignoring nonterminal records. Use Effect Schema for the envelopes that affect the result: `turn.completed` with pinned-version `usage` fields and `turn.failed` with `error.message`. Keep the parser structural, not a full mirror of Codex's item union. Top-level `error` can describe transient output and is not terminal evidence by itself. Require exactly one terminal record and one exit. A valid completion and exit zero mean success. A valid failure with nonzero exit and the recorded terminal `exceeded retry limit, last status: 429 Too Many Requests` message means `Quota`; other combinations mean `AgentError`. Do not search raw output for `429` or surface raw event data. A whole-output parse would delay validation and make output size unbounded.

### Provide one default image without requiring it

Keep image sources outside the workspace under `images/agent-codex/`. Start with the spike's digest-pinned Node 24 Debian slim base and Codex CLI `0.172.0`; retain the non-root `agent` account and a writable home and `/work`. Include Git, CA certificates and the sandbox's workspace/process tooling; do not bundle gateway settings, credentials, or MCP servers. Build and load locally into the microsandbox cache and print the digest from the imported OCI manifest. Do not require a registry publish or pin that local digest into the adapter. A caller can extend the image or bring a compatible one; only the command and guest layout contract matter.

## Risks / Trade-offs

- [Codex flattens gateway failures to text] → Match only the recorded terminal 429 message and fixture-test that shape; unrecognized failures fail closed as `agent-error`. Re-record success and failure when bumping the CLI.
- [Pinned CLI or custom image changes trust, TLS, or JSONL behavior] → Boot the exact built digest without a pull, then run a gated real turn through the sandbox proxy with a hostile project config fixture. An image supplied by the caller must itself be trusted and protocol-compatible.
- [Provider output can be large or include sensitive content] → Cap the retained record, discard stderr and nonterminal payloads, and verify no prompt or raw payload is exposed in errors or logs.

## Migration Plan

Add the adapter and base image without changing existing callers. The later CLI change will select the adapter and supply an image reference. Until then, build and cache-load the image explicitly for smoke testing; rollback is removal of this additive package and its image sources.
