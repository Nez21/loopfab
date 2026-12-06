## Context

The spec and build stations each keep one record per work item ID in their own namespace (`refs/loopfab/runs/<stage>/<id>`) and refuse a finished record. A workflow can run the same stage several times for one item (spec, revise; build, build again), and the spec station can already revise a published draft from feedback and move its branch.

## Goals / Non-Goals

**Goals:** route stage outcomes from configuration; resume a workflow exactly where it stopped; build on the spec commit without a manual merge; bound loops with a step budget.

**Non-Goals:** the approval gate (`add-approval-gate`); code review and verify stages; running steps in parallel; a workflow package outside `apps/cli` (the runner only composes stations, which only apps may do).

## Decisions

- **Schema.** `workflows.<name> = { start, maxSteps?, steps: { <step>: { stage: spec | build, feedback?: true, on?: { <outcome>: <step> | done | stop } } } }`. Names use the work item ID pattern. The config is refused when `start` or a target names no step, a step is called `done` or `stop`, an outcome is not one that stage can produce, `quota` or `questions` is routed, or `feedback` is set on a build step.
- **Built-ins.** `feature` and `fix` exist unless the config defines a workflow with the same name, which replaces it.
- **Step records.** Step `n` of a given step name runs with the stage records in namespace `<workflow>-<step>-<n>`, so a revise or a second build starts a fresh record without changing the stations. Branches stay `loopfab/spec/<id>` and `loopfab/build/<id>`.
- **Workflow record.** Namespace `workflow`, file `workflow.json`: version, workflow name, base, issue digest, steps (`step`, `stage`, `namespace`, and once finished `outcome` and the published `commit`), the latest build feedback, and the end. A step is appended and saved before it runs; its outcome is saved when the stage returns. A rerun finds the last step without an outcome and runs it again, and the stage resumes its own record.
- **Bases.** A spec step without feedback starts from the workflow base. A `feedback` spec step revises the latest published spec commit with the latest build feedback. A build step after a published spec builds `spec.implementation(id)` with the change folder fixed, on the latest spec commit; otherwise it builds the issue on the workflow base.
- **Feedback.** When a build step ends without publishing, its outcome summary and the tail (8 KiB each) of the last check's stdout and stderr become the feedback. A `feedback` step without a published spec or feedback ends the workflow as `stop`.
- **Budget.** `maxSteps` counts stage runs, not resumes. Reaching it before starting another step ends the workflow as `budget-exhausted`.
- **Exit codes.** 0 done, 1 stage failure (rerun retries the step), 2 refused, 3 quota, 4 stop or budget, 5 questions.
- **Preflight.** The checks of `loopfab spec`/`build` apply. A new workflow also needs `loopfab/spec/<id>` and `loopfab/build/<id>` to be absent. A rerun keeps the recorded workflow, base and issue and refuses changes to them.

## Risks / Trade-offs

- Step records are spread over namespaces → `loopfab status <id>` lists each step with its history command.
- A revise loop can repeat a bad design → the step budget bounds it.

## Migration Plan

New command and new config key; existing commands and configs are unchanged.
