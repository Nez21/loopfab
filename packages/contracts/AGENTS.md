# @loopfab/contracts

Defines work items, the provider-neutral Agent service and the RunState service. Runtime dependency: Effect only. Keep file I/O, VM and workspace handling, and provider-specific behavior in callers and adapters.

Each `Agent.run` on one binding continues that binding's conversation; a new binding starts a new one. `save` returns the conversation as opaque files and `restore` loads them into a fresh binding, so a stage can continue a conversation in another VM.

`RunState` stores a run as a status, an optional checkpoint commit and opaque files, saved with compare-and-swap on the revision the caller loaded. Callers own the format of their files. Callers run `save` uninterruptibly so a committed save is always reported; an adapter marks the work before its commit as interruptible.

The main export is the production contract. Export the handler-backed Agent test Layer and the in-memory RunState from `./testing`. Package tests do not need a provider, process, VM, or network.
