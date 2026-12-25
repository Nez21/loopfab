# @loopfab/contracts

Defines work items, the provider-neutral Agent service, the RunState service, the Telemetry, Scores, Benchmarks and Transcripts services and lifecycle events. Runtime dependency: Effect only. Keep file I/O, VM and workspace handling, and provider-specific behavior in callers and adapters.

Each `Agent.run` on one binding continues that binding's conversation; a new binding starts a new one. `save` returns the conversation as opaque files and `restore` loads them into a fresh binding, so a stage can continue a conversation in another VM. A finished turn returns its token usage when the provider reports one; callers treat a missing `usage` as unknown, not zero.

`RunState` stores a run as a status, an optional checkpoint commit and opaque files, saved with compare-and-swap on the revision the caller loaded. Callers own the format of their files. Callers run `save` uninterruptibly so a committed save is always reported; an adapter marks the work before its commit as interruptible.

`Transcripts` keeps opaque texts per work item, numbered from 1. `turn.started` carries the prompt for the CLI, which stores it and never prints it.

`Telemetry` appends opaque single-line entries to a per-work-item log and lists the logs. Stations never use it: the CLI records telemetry from the event stream. `reportOperation` adds `durationMs`, measured with `Clock`, to every end event it emits.

`Scores` is a second log of the same kind, for judge results; both check entries with `logInputProblem`. It is apart from telemetry because a score holds text written by an agent. `Benchmarks` is a third, keyed by suite name instead of work item.

The main export is the production contract. Export the handler-backed Agent test Layer, and the in-memory RunState, Telemetry, Scores, Benchmarks and Transcripts from `./testing`. Package tests do not need a provider, process, VM, or network.
