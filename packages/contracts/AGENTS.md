# @loopfab/contracts

Defines work items and the provider-neutral Agent service. Runtime dependency: Effect only. Keep file I/O, VM and workspace handling, and provider-specific behavior in callers and adapters.

The main export is the production contract. Export the handler-backed Agent test Layer from `./testing`. Package tests do not need a provider, process, VM, or network.
