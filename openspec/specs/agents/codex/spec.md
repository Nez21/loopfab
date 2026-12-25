# agents/codex Specification

## Purpose

Runs a single Codex CLI turn in a prepared microVM and maps its outcome to the provider-neutral Agent contract. Defines the base image and the boundary for caller-supplied images.

## Requirements

### Requirement: Run Codex in the prepared VM

The adapter SHALL run one noninteractive Codex turn in the caller's prepared `/work` using the guest executable. It SHALL send the prompt as input, not as shell code or command arguments. It SHALL use the caller's gateway and model configuration without taking ownership of the VM, changing its network policy, or receiving the real gateway credential.

#### Scenario: Prompt is passed as data

- **GIVEN** a VM with a prepared `/work` and an allowed HTTPS gateway
- **WHEN** the caller submits a multiline prompt whose first line starts with `--`
- **THEN** the guest Codex process receives the prompt as data followed by EOF
- **AND** its workspace changes remain in the caller's VM

#### Scenario: Gateway credential stays on the host

- **GIVEN** the sandbox binds a credential to the allowed gateway host
- **WHEN** the adapter starts Codex using that credential's environment variable name
- **THEN** only the sandbox's placeholder is present in the guest, and only the sandbox proxy substitutes the real credential

#### Scenario: Candidate config cannot choose the provider

- **GIVEN** `/work` contains project configuration naming another provider or an MCP server
- **WHEN** a turn runs
- **THEN** the adapter uses the caller-supplied provider settings and does not start that project's MCP server

### Requirement: Report successful turn completion

A turn SHALL succeed only after a valid Codex completion event and a successful process exit, with no conflicting terminal failure, and SHALL report the usage counts of that completion event. The adapter SHALL frame stdout JSONL independently of stderr and SHALL NOT treat model messages, tool output, or stderr as terminal evidence.

#### Scenario: Completion split across chunks

- **WHEN** a valid completion record is split across stdout chunks with stderr interleaved, followed by exit zero
- **THEN** the turn succeeds without exposing the raw completion record or stderr

#### Scenario: Usage of the completion

- **WHEN** the completion record reports `input_tokens` 1200, `cached_input_tokens` 800, `output_tokens` 300 and `reasoning_output_tokens` 120 without `cache_write_input_tokens`, followed by exit zero
- **THEN** the turn succeeds with those four counts and no cache-write count

#### Scenario: Exit zero without completion

- **WHEN** the process exits zero without a valid completion record
- **THEN** the turn fails as `agent-error`

#### Scenario: Completion followed by nonzero exit

- **WHEN** the process reports completion but then exits nonzero
- **THEN** the turn fails as `agent-error`

### Requirement: Classify terminal turn failures

The adapter SHALL return `quota` for recognized terminal gateway quota or usage-limit evidence and `agent-error` for other expected failures, including malformed protocol data or runtime failures. It SHALL NOT include raw output, prompt text, or credentials in failures or logs.

#### Scenario: Gateway exhausts its request limit

- **WHEN** Codex reports a terminal failure matching the recorded gateway retry-exhausted HTTP 429 message and exits nonzero
- **THEN** the turn fails as `quota`

#### Scenario: A model message mentions a limit

- **WHEN** a model message, tool output, or stderr contains the quota marker without a terminal quota failure
- **THEN** the marker does not affect the outcome

#### Scenario: Terminal record is malformed

- **WHEN** stdout contains a malformed JSONL record or a completion or failure record with an invalid payload
- **THEN** the turn fails as `agent-error` without exposing the record

### Requirement: Bound and cancel the invocation

The adapter SHALL enforce a finite deadline across process startup, prompt delivery and event consumption. It SHALL bound retained output, stop the command on timeout or caller interruption, and leave the caller's VM open. Timeout SHALL be `agent-error`; caller interruption SHALL remain interruption. The adapter SHALL NOT restart the turn.

#### Scenario: Provider disconnect stalls Codex

- **WHEN** the process does not terminate before the deadline
- **THEN** the adapter stops it and returns `agent-error` without starting another turn

#### Scenario: Caller interrupts the turn

- **WHEN** the caller interrupts while Codex is running
- **THEN** the command stops, the caller observes interruption, and the VM can still run another command

### Requirement: Supply a compatible Codex base image

The project SHALL provide a buildable non-root OCI base image with pinned upstream base and Codex CLI versions, a writable guest home and `/work`, and Git and the guest tools required for workspace handoff. It SHALL contain no bundled gateway settings, credentials, or MCP servers. A caller MAY boot an extension or another compatible image by digest without changing the adapter.

#### Scenario: Boot the supplied image

- **WHEN** the project builds and loads the base image into the sandbox image cache
- **THEN** the emitted digest reference boots from that cache and runs the pinned Codex version as a non-root user

#### Scenario: Boot a compatible custom image

- **GIVEN** the caller boots a digest-pinned image with the compatible Codex CLI and guest workspace layout
- **WHEN** the adapter runs a turn
- **THEN** it uses the same invocation and outcome contract without checking for a project-owned image name

### Requirement: Name the agent-error reason

The adapter SHALL give each `agent-error` one reason: `configuration` for unusable adapter options, `runtime` for sandbox command failures, `timeout` for the deadline, `network` when Codex reports waiting for the network in three consecutive records, `protocol` for malformed, contradictory or missing terminal records, `turn-failed` for a non-quota terminal Codex failure, and `exit` for a nonzero exit without a terminal failure. It SHALL include the exit code when the process exited.

#### Scenario: Codex reports another terminal failure

- **WHEN** Codex reports a terminal failure that is not quota and exits nonzero
- **THEN** the turn fails as `agent-error` with reason `turn-failed` and the exit code, without the failure message

#### Scenario: Codex stalls past the deadline

- **WHEN** the process does not terminate before the deadline
- **THEN** the turn fails as `agent-error` with reason `timeout`

#### Scenario: Codex cannot reach the endpoint

- **WHEN** Codex prints three consecutive `Reconnecting... waiting for network` error records
- **THEN** the turn fails as `agent-error` with reason `network` without waiting for the deadline

#### Scenario: Network recovers

- **WHEN** Codex prints two network-wait records and then any other record
- **THEN** the count starts again and the turn continues

### Requirement: Resume the recorded Codex session

The adapter SHALL record the UUID thread id that Codex reports for a binding's first turn, including a failed turn, and run each later turn with `codex exec resume` for that thread. It SHALL treat an invalid thread id, or a later turn reporting another thread, as `agent-error` with reason `protocol`.

#### Scenario: Second turn resumes the first

- **GIVEN** a first turn that reported thread `T`
- **WHEN** the caller runs another turn on the same binding
- **THEN** Codex runs `exec resume` for `T` with the same provider settings and the prompt as input

#### Scenario: Resumed turn reports another thread

- **WHEN** a resumed turn reports a thread other than `T`
- **THEN** the turn fails as `agent-error` with reason `protocol`

### Requirement: The session is the thread's rollout file

The adapter SHALL save exactly one file, `sessions/YYYY/MM/DD/rollout-<stamp>-<thread>.jsonl` under `$CODEX_HOME`, for the recorded thread, and fail with reason `protocol` when that file is missing, ambiguous or larger than 64 MiB. Restore SHALL accept exactly one such file with a UUID thread, write it to the same path under `$CODEX_HOME` through stdin, and record the thread so the next turn runs `codex exec resume <thread>`. Other session files SHALL fail with reason `protocol`.

#### Scenario: Resume a restored thread

- **GIVEN** a fresh binding restored with the rollout file of thread `T`
- **WHEN** the stage submits a prompt
- **THEN** the adapter runs `codex exec resume` with `T`

#### Scenario: Unexpected session files

- **WHEN** a stage restores files with a path outside `sessions/` or more than one file
- **THEN** the call fails with reason `protocol` and nothing is written

### Requirement: Deliver supported transcript items during a turn

When the caller enables transcript delivery, the adapter SHALL forward recognized agent messages, command starts, command results and finished file edits from framed Codex stdout as provider-neutral items during the turn. The adapter SHALL omit raw provider envelopes, stderr, reasoning, and unrecognized item types from the transcript.

#### Scenario: Command result arrives before process exit

- **WHEN** Codex emits a supported command start and result while the process remains running
- **THEN** the caller receives both items before the process exits, with a shared item identity
- **AND** the command result carries the available output and exit status

#### Scenario: The transcript sink is slow

- **WHEN** the caller's transcript sink takes time to accept items while Codex runs
- **THEN** the adapter delivers every supported item in order, waiting for the sink to accept each item before reading the next
- **AND** the turn's execution deadline keeps its existing meaning: when it passes, the turn fails as `timeout` and the guest process is stopped

#### Scenario: Caller does not enable transcript delivery

- **WHEN** the caller runs a turn without requesting transcript delivery
- **THEN** the adapter returns the established turn outcome without emitting transcript items

#### Scenario: Codex edits files

- **WHEN** Codex finishes an edit that adds one file and updates another
- **THEN** the caller receives one item with both paths, the kind of each change and the outcome `applied`

#### Scenario: An edit cannot be applied

- **WHEN** Codex reports a file edit as failed
- **THEN** the caller receives the item with the outcome `failed`

### Requirement: Pass caller instructions to every turn

When the caller supplies instructions, the adapter SHALL give them to Codex as developer instructions on the first turn and on every resumed turn, apart from the prompt. Their text SHALL reach Codex unchanged and SHALL NOT be able to set another Codex option. Without instructions the invocation SHALL be the same as before.

#### Scenario: Resumed turn

- **GIVEN** an agent bound with instructions
- **WHEN** it runs a first turn and then a second turn in the same conversation
- **THEN** both Codex invocations carry the instructions and each prompt holds only the caller's prompt

#### Scenario: Text with quotes and newlines

- **WHEN** the instructions hold quotes, backslashes, newlines and a line `model="other"`
- **THEN** Codex receives that exact text as instructions and still uses the caller's model

### Requirement: Find skills the caller mounts

The adapter SHALL name one absolute guest folder where Codex finds skills. When the caller mounts skill folders there, Codex SHALL offer them on first and resumed turns although the workspace is untrusted and user configuration is ignored. The adapter SHALL NOT write to that folder.

#### Scenario: Mounted skill on a resumed turn

- **GIVEN** a VM with a skill mounted read-only in that folder, whose text holds a code word that is not in its description
- **WHEN** a first turn and a resumed turn in a new VM each ask for the code word of that skill
- **THEN** both answers hold the code word
