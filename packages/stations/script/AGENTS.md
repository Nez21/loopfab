# @loopfab/script

Runs one command that the repository configures on a build commit, with no agent. The station clones the commit into a fresh VM, installs the dependencies when the input has them, and runs the command with `sh -c` at the root.

- Depends on `@loopfab/attempt`, `@loopfab/dependencies`, `@loopfab/sandbox` and `effect` only (`type:station`).
- Outcomes: `passed` (exit 0) and `failed` (another exit code, a timeout, or a failed dependency fetch) with the command that failed and its result. A VM that cannot be created or prepared is a `StageFailure`.
- The VM holds no secret and reaches only the hosts in `allow`. The station never writes to the repository, so what the command changes is lost with the VM.
- There is no run record: a rerun repeats the command.
- Tests run against `makeSandboxFake` and a real git repository.
