# Tasks

## 1. Check VM size

- [x] 1.1 Add optional `resources` to the attempt `CheckSpec` and pass it to the check VM. Add `resources` to the build input check and pass it through. Verify with build station tests that the check VM is created with the requested size and without one when unset.

## 2. Configuration

- [x] 2.1 Accept `agent.cpus`, `agent.memoryMib`, `build.check.cpus` and `build.check.memoryMib` in the config schema, resolve them in the settings, and set them on the agent VM spec and the build check. Test decoding, refusal of non-positive values, and that build, spec, review and workflow runs pass the sizes on.
- [x] 2.2 Document the keys in `examples/full/.loopfab/config.yaml` and the CHANGELOG, then run `pnpm check` and validate the change.
