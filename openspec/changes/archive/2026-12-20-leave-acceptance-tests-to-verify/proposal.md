## Why

In the live run of `status-stage-with-id`, the spec agent wrote task 1.3, "update the superseded refusal case" in an acceptance test file. The build may not change acceptance tests in this repository, so it left the task open. Conformance then reported the open task as a high finding, the repair build could change nothing, and the workflow stopped. Verify already owns acceptance tests: it writes them for ADDED and MODIFIED scenarios and retires earlier ones for modified and removed scenarios.

## What Changes

- The OpenSpec draft and revise prompts tell the agent not to add tasks that write, update or delete acceptance tests, because verify does that.
- The conformance prompt names the acceptance test paths and tells the agent not to report a task, requirement or decision about changing those files.

## Impact

- `packages/adapters/spec-egm-openspec/src/index.ts` and `packages/stations/verify/src/conformance.ts`, with tests.
