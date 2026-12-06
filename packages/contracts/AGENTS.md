# @loopfab/contracts

Defines work items and the provider-neutral Agent service. Runtime dependency: Effect only. Keep file I/O, VM and workspace handling, and provider-specific behavior in callers and adapters.

Each `Agent.run` on one binding continues that binding's conversation; a new binding starts a new one.

The main export is the production contract. Export the handler-backed Agent test Layer from `./testing`. Package tests do not need a provider, process, VM, or network.
