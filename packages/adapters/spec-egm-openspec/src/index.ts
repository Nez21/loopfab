import { Spec, SpecError, listProblems } from '@loopfab/contracts'
import type { CheckOutput, SpecProblem, SpecReviewStage, SpecScenario, WorkItem } from '@loopfab/contracts'
import { Effect, Layer, Option, Schema } from 'effect'

const SEPARATOR = '\u{1E}'
const OPEN_SPEC_PROPOSE = '/opt/loopfab/openspec-propose/SKILL.md'
const EGM = '/opt/loopfab/egm'
const EGM_BRAINSTORM = `${EGM}/skills/egm-brainstorm/SKILL.md`
const EGM_REVIEW = `${EGM}/skills/egm-review/SKILL.md`
const REVIEW_TARGET = '/tmp/loopfab-review-input/target.md'
const IMPLEMENTATION_HEADING = 'Detailed Implementation Plan'
const EGM_RESOLVE = `${EGM}/skills/egm-resolve/SKILL.md`

const PROJECT_FILE = /^openspec\/(?:config\.ya?ml|project\.md|specs\/.+|changes\/.+)$/s

// The propose skill stops without drafting when OpenSpec finds no project; an `openspec/` folder alone is not one.
export const isOpenSpecProject = (paths: readonly string[]) => paths.some((path) => PROJECT_FILE.test(path))

const directoryOf = (item: WorkItem) => `openspec/changes/${item.id}`

const ValidateReport = Schema.Struct({
    items: Schema.Array(
        Schema.Struct({
            id: Schema.String,
            type: Schema.String,
            valid: Schema.Boolean,
            issues: Schema.Array(Schema.Struct({ level: Schema.String, path: Schema.String, message: Schema.String })),
        }),
    ),
})

const StatusReport = Schema.Struct({
    artifactPaths: Schema.Record(
        Schema.String,
        Schema.Struct({ outputPath: Schema.String, existingOutputPaths: Schema.Array(Schema.String) }),
    ),
})

const MissingReport = Schema.Struct({
    status: Schema.NonEmptyArray(Schema.Struct({ code: Schema.Literal('unknown_item') })),
})

const decodeJson = <Report extends Schema.Top & { readonly DecodingServices: never }>(schema: Report) =>
    Schema.decodeUnknownOption(Schema.fromJsonString(schema))

const readValidate = decodeJson(ValidateReport)
const readStatus = decodeJson(StatusReport)
const readMissing = decodeJson(MissingReport)

const DeltaReport = Schema.Struct({
    deltas: Schema.Array(
        Schema.Struct({
            spec: Schema.String,
            operation: Schema.String,
            requirement: Schema.optionalKey(
                Schema.Struct({
                    name: Schema.String,
                    scenarios: Schema.Array(Schema.Struct({ name: Schema.String, rawText: Schema.String })),
                }),
            ),
            rename: Schema.optionalKey(Schema.Struct({ from: Schema.String, to: Schema.String })),
        }),
    ),
})

const readDeltas = decodeJson(DeltaReport)

const MainSpec = Schema.Struct({
    id: Schema.String,
    requirements: Schema.Array(
        Schema.Struct({
            name: Schema.String,
            scenarios: Schema.Array(Schema.Struct({ name: Schema.String, rawText: Schema.String })),
        }),
    ),
})

const readMainSpec = decodeJson(MainSpec)

const broken = (detail: string) => Effect.fail(new SpecError({ detail }))

const issuePath = (directory: string, path: string) =>
    path === '' || path === 'file' ? {} : { path: `${directory}/specs/${path}` }

const problems = (item: WorkItem, output: CheckOutput) =>
    Effect.suspend((): Effect.Effect<readonly SpecProblem[], SpecError> => {
        const parts = output.stdout.split(`\n${SEPARATOR}\n`)

        if (parts.length !== 3) {
            return broken('the OpenSpec check printed no separator')
        }

        const directory = directoryOf(item)
        const [validateText = '', statusText = '', fileList = ''] = parts

        if (Option.isSome(readMissing(validateText))) {
            return Effect.succeed([{ message: `the change folder ${directory} was not found` }])
        }

        const validate = readValidate(validateText)

        if (Option.isNone(validate)) {
            return broken('openspec validate printed no readable report')
        }

        const change = validate.value.items.find((entry) => entry.type === 'change' && entry.id === item.id)

        if (change === undefined) {
            return Effect.succeed([{ message: `the change folder ${directory} was not found` }])
        }

        const status = readStatus(statusText)

        if (Option.isNone(status)) {
            return broken('openspec status printed no readable report')
        }

        const issues = change.issues.map((issue) => ({
            ...issuePath(directory, issue.path),
            message: `${issue.level}: ${issue.message}`,
        }))
        const missing = Object.entries(status.value.artifactPaths)
            .filter(([, artifact]) => artifact.existingOutputPaths.length === 0)
            .map(([name, artifact]) => ({
                path: `${directory}/${artifact.outputPath}`,
                message: `the ${name} artifact is missing`,
            }))
        const nativePaths = new Set([
            `/work/${directory}/.openspec.yaml`,
            ...Object.values(status.value.artifactPaths).flatMap(({ existingOutputPaths }) => existingOutputPaths),
        ])
        const unexpected = fileList
            .split('\0')
            .filter((path) => path !== '' && !nativePaths.has(path))
            .map((path) => ({
                path: path.slice('/work/'.length),
                message: 'not an artifact declared by the OpenSpec schema',
            }))
        const found = [...issues, ...missing, ...unexpected]

        if (found.length === 0) {
            if (!change.valid) {
                return Effect.succeed([{ message: 'openspec validate reported the change invalid without issues' }])
            }

            if (output.exitCode !== 0) {
                return broken(`the OpenSpec check exited ${output.exitCode} without reporting problems`)
            }
        }

        return Effect.succeed(found)
    })

const operationOf = (operation: string): SpecScenario['operation'] | undefined => {
    if (operation === 'ADDED') {
        return 'added'
    }

    if (operation === 'MODIFIED') {
        return 'modified'
    }

    return undefined
}

type Delta = (typeof DeltaReport.Type)['deltas'][number]
type MainSpecReport = typeof MainSpec.Type

const changedScenarios = (deltas: readonly Delta[]): SpecScenario[] =>
    deltas.flatMap((delta) => {
        const operation = operationOf(delta.operation)

        if (operation === undefined || delta.requirement === undefined) {
            return []
        }

        const requirement = delta.requirement.name

        return delta.requirement.scenarios.map((scenario) => ({
            capability: delta.spec,
            requirement,
            scenario: scenario.name,
            operation,
            text: scenario.rawText,
        }))
    })

const retiredRequirement = (delta: Delta): { name: string; kept: ReadonlySet<string> } | undefined => {
    if (delta.operation === 'REMOVED' && delta.requirement !== undefined) {
        return { name: delta.requirement.name, kept: new Set() }
    }

    if (delta.operation === 'RENAMED' && delta.rename !== undefined) {
        return { name: delta.rename.from, kept: new Set() }
    }

    if (delta.operation === 'MODIFIED' && delta.requirement !== undefined) {
        return {
            name: delta.requirement.name,
            kept: new Set(delta.requirement.scenarios.map((scenario) => scenario.name)),
        }
    }

    return undefined
}

const removedScenarios = (deltas: readonly Delta[], specs: readonly MainSpecReport[]): SpecScenario[] =>
    deltas.flatMap((delta) => {
        const retired = retiredRequirement(delta)
        const requirement = specs
            .find((spec) => spec.id === delta.spec)
            ?.requirements.find((candidate) => candidate.name === retired?.name)

        if (retired === undefined || requirement === undefined) {
            return []
        }

        return requirement.scenarios
            .filter((scenario) => !retired.kept.has(scenario.name))
            .map((scenario) => ({
                capability: delta.spec,
                requirement: requirement.name,
                scenario: scenario.name,
                operation: 'removed' as const,
                text: scenario.rawText,
            }))
    })

const scenariosOf = (id: string, output: CheckOutput) =>
    Effect.suspend((): Effect.Effect<readonly SpecScenario[], SpecError> => {
        const [shown = '', ...mainSpecs] = output.stdout.split(`\n${SEPARATOR}\n`)

        if (Option.isSome(readMissing(shown))) {
            return broken(`the change ${id} was not found`)
        }

        if (output.exitCode !== 0) {
            return broken(`openspec show exited ${output.exitCode}`)
        }

        const report = readDeltas(shown)
        const specs = mainSpecs.map((text) => readMainSpec(text))

        if (Option.isNone(report) || specs.some((spec) => Option.isNone(spec))) {
            return broken('openspec show printed no readable deltas')
        }

        return Effect.succeed([
            ...changedScenarios(report.value.deltas),
            ...removedScenarios(
                report.value.deltas,
                specs.flatMap((spec) => Option.toArray(spec)),
            ),
        ])
    })

const scenariosCommand = (id: string) => {
    const deltas = `openspec/changes/${id}/specs`

    return [
        `openspec show '${id}' --type change --json --deltas-only --no-interactive --no-color; shown=$?`,
        `find '${deltas}' -name spec.md 2>/dev/null | sort | while IFS= read -r file; do capability=\${file#'${deltas}/'}; capability=\${capability%/spec.md}; if [ -f "openspec/specs/$capability/spec.md" ]; then printf '\\n\\036\\n'; openspec show "$capability" --type spec --json --no-interactive --no-color; fi; done`,
        'exit "$shown"',
    ].join('; ')
}

const planningGuidance = `The EGM skills share the files in \`${EGM}/resources/\`; the skill folders have no \`resources/\` of their own.

Read the issue and relevant specs and code before deciding whether to brainstorm. Draft directly if the problem, in/out scope, observable behavior, and success criteria are settled and no consequential tradeoff remains. Brainstorm only when a missing answer or competing option could change requirements, scope, compatibility, risk, or design direction. Look up facts before asking; leave reversible implementation details to the draft.

When brainstorming is necessary, follow \`${EGM}/skills/egm-brainstorm/SKILL.md\`. Use the Loopfab interview for decision-changing questions, explicit readiness on an anchored hypothesis before fresh Goldfish, and explicit alignment on the synthesized brief. Stop brainstorming once the brief states the problem, scope, observable success, and agreed direction, and the user has resolved or explicitly accepted all consequential objections. Reopen only if new evidence changes the direction. Exhausting the interview budget is not approval. Keep the working brief private; carry its settled decisions into the native OpenSpec artifacts.`

const NEW_CAPABILITY = `- A spec delta that creates a capability starts with a \`## Purpose\` of at least one full sentence (50 characters or more) saying what the capability is for; archiving copies it into the new spec, and a missing Purpose fails the archive.`

const TESTABLE_SCENARIOS = `- Every scenario states its trigger and an outcome an automated acceptance test can observe through a public interface, such as command output, an exit code, a file, a Git ref or an API response. Name concrete values; do not describe qualities such as "correctly", "properly" or "quickly". Verify turns each ADDED or MODIFIED scenario into a test, and a scenario it cannot test costs a verify run.`

const ACCEPTANCE_TESTS = `- Do not add tasks that write, update or delete acceptance tests for the change's scenarios. Verify writes them for ADDED and MODIFIED scenarios and retires earlier ones for modified and removed scenarios, and the build may not change them.`

const draftPrompt = (item: WorkItem) => {
    const directory = directoryOf(item)

    return `You are the Elephant planner for OpenSpec change \`${item.id}\`.

${planningGuidance}

Read \`${OPEN_SPEC_PROPOSE}\` for the OpenSpec artifact workflow and use \`${EGM}/skills/egm-draft/SKILL.md\` to develop the design. If Loopfab returns reviewer findings, use \`${EGM_RESOLVE}\` to assess and address them.

Loopfab integration:
- Follow the OpenSpec skill for artifact instructions and use the repository's configured schema. Write only under \`${directory}/\`; record EGM decisions in those artifacts, not in a separate brief, design draft, or review log.
- Use the interview instructions supplied by Loopfab for questions and scope decisions, not the skills' chat or section-approval steps. Carry the user's answers into the OpenSpec artifacts.
- Do not spawn reviewers yourself; Loopfab dispatches Goldfish when required. Do not implement, approve, apply, or archive the change.
${NEW_CAPABILITY}
${TESTABLE_SCENARIOS}
${ACCEPTANCE_TESTS}
- Before handing the draft back, run \`openspec validate ${item.id} --strict\` and check \`openspec status --change ${item.id}\` for missing artifacts.

Issue:

${item.body}`
}

const revisionPrompt = (item: WorkItem, feedback: string) => {
    const directory = directoryOf(item)

    return `You are the Elephant planner revising OpenSpec change \`${item.id}\` in \`${directory}/\`.

The change was published, and acting on it produced the feedback below. Read the change, then use \`${EGM_RESOLVE}\` to assess the feedback against the change, the current specs and the relevant source. Revise the artifacts where the feedback shows the change is wrong or incomplete. Keep agreed scope unless the user decides otherwise; if the feedback needs a scope decision, ask through Loopfab's interview instructions. Read \`${OPEN_SPEC_PROPOSE}\` for the OpenSpec artifact workflow.

${planningGuidance}

Loopfab integration:
- Write only under \`${directory}/\`; record decisions in those artifacts.
- Do not spawn reviewers yourself; Loopfab dispatches Goldfish when required. Do not implement, approve, apply, or archive the change.
${NEW_CAPABILITY}
${TESTABLE_SCENARIOS}
${ACCEPTANCE_TESTS}
- Before handing the revision back, run \`openspec validate ${item.id} --strict\` and check \`openspec status --change ${item.id}\` for missing artifacts.

Feedback:

${feedback}

Issue:

${item.body}`
}

const brainstorm = {
    prompt: `Use \`${EGM_BRAINSTORM}\` for Goldfish Review & Synthesis of the confirmed working hypothesis.

Loopfab has already dispatched the reviewers in fresh, isolated sessions. Do not write a second dispatch request or call native subagents. Use the validated reports and confirmed hypothesis supplied by Loopfab.

When Loopfab returns the reports, synthesize them into the upstream concepts brief. Keep it private, outside the OpenSpec artifacts. Use the Loopfab interview to resolve or explicitly accept consequential objections and confirm alignment before carrying the settled decisions into the OpenSpec artifacts. Do not publish the brief.`,
    reviewers: [
        { id: 'design', persona: 'design_critic' },
        { id: 'codebase-details', persona: 'codebase_details' },
        { id: 'zoom-out', persona: 'zoom_out' },
        { id: 'comprehension', persona: 'comprehension' },
        { id: 'implementation-readiness', persona: 'implementation_readiness' },
        { id: 'structural', persona: 'structural' },
        { id: 'inventive-catalyst', persona: 'inventive_catalyst' },
    ].map(({ id, persona }) => ({
        id,
        prompt: `Read \`${EGM}/agents/${persona}.md\` and apply it in BRAINSTORM mode.`,
    })),
}

const reviewStages: readonly SpecReviewStage[] = [
    {
        name: 'Initial Zoom Out',
        assignments: [{ id: 'initial-zoom-out', report: 'false-compromise' }, { id: 'inventive-catalyst' }],
    },
    {
        name: 'Comprehension',
        assignments: [
            {
                id: 'comprehension',
                prompt: `Read \`${EGM}/agents/comprehension.md\` and review only the supplied draft at \`${REVIEW_TARGET}\`. Do not consult outside context or use a document standard.`,
                workspace: 'draft',
                report: 'comprehension',
            },
        ],
    },
    {
        name: 'Critic',
        assignments: [{ id: 'design-critic' }, { id: 'structural' }, { id: 'feature-style' }],
    },
    {
        name: 'Intermediate Zoom Out',
        assignments: [
            {
                id: 'intermediate-zoom-out',
                priorReports: [
                    'initial-zoom-out',
                    'inventive-catalyst',
                    'comprehension',
                    'design-critic',
                    'structural',
                    'feature-style',
                ],
            },
        ],
    },
    {
        name: 'Implementation Readiness',
        assignments: [{ id: 'implementation-readiness' }, { id: 'codebase-details' }, { id: 'implementation-style' }],
    },
]

const review = (item: WorkItem) => ({
    prompt: `You are the dedicated review orchestrator for the validated OpenSpec change in \`${directoryOf(item)}/\`. Read \`${EGM_REVIEW}\` and run it in \`uninterrupted\` mode. Use \`${REVIEW_TARGET}\` as TargetFile: Loopfab prepares this read-only temporary document from the OpenSpec artifacts and marks the implementation section with \`## ${IMPLEMENTATION_HEADING}\`. Use relevant current OpenSpec specs and repository source as baseline context where the skill permits it; do not ask the user for additional context.

Follow the pinned skill for per-role instructions, document ranges and rubrics. Use the absolute installed paths under \`${EGM}\`. Request dispatch for exactly the current stage through the Loopfab protocol instead of spawning native children. Match each upstream reviewer to the corresponding assignment ID supplied by Loopfab. The host verifies every report and retains raw findings with their reviewer IDs; do not substitute your own findings. Keep temporary review material outside the candidate. Do not pause for approvals, revise the candidate, implement, or publish review artifacts.`,
    implementationFile: 'tasks.md',
    implementationHeading: IMPLEMENTATION_HEADING,
    stages: reviewStages,
})

const repairPrompt = (item: WorkItem, found: readonly SpecProblem[]) =>
    `The OpenSpec change \`${item.id}\` failed its check:

${listProblems(found)}

Fix these problems inside \`${directoryOf(item)}/\`, then run \`openspec validate ${item.id} --strict\` and \`openspec status --change ${item.id}\` again. Do not implement the change.`

const implementationPrompt = (id: string) =>
    `Implement the OpenSpec change \`${id}\` in \`openspec/changes/${id}/\`.

Read its proposal, design, spec deltas and tasks, and run \`openspec instructions apply --change ${id}\` for the apply guidance. Work through the tasks in order and tick each one in \`openspec/changes/${id}/tasks.md\` when it is done.

Do not change any other file in the change folder, and do not archive the change.`

const conformancePrompt = (id: string) =>
    `Check whether the code at the reviewed commit implements the OpenSpec change \`${id}\` in \`openspec/changes/${id}/\`.

Read its proposal, design, spec deltas (\`specs/**/spec.md\`) and \`tasks.md\`, then the code they concern. Report:
- completeness: tasks not ticked or ticked but not done, requirements or scenarios with no implementation, and scenarios with no test where the change asks for one;
- correctness: code that contradicts a requirement or scenario, or handles a scenario's WHEN differently from its THEN;
- coherence: departures from decisions in \`design.md\` or from the change's stated scope.

Use "critical" or "high" only when a requirement, scenario or task is unmet; "medium" for a partial or doubtful implementation; "low" for suggestions. Do not report code style or problems unrelated to the change. Do not run \`openspec archive\` or change any file.`

const PROGRESS_CHECK = `const { progress } = JSON.parse(require('node:fs').readFileSync(0, 'utf8')); if (progress && progress.remaining > 0) { console.error(progress.remaining + ' of ' + progress.total + ' tasks are not done'); process.exit(1) }`

const archiveCommand = (id: string) =>
    [
        'set -e',
        `progress=$(openspec instructions apply --change '${id}' --json --no-color)`,
        `printf '%s' "$progress" | node -e "${PROGRESS_CHECK}"`,
        `openspec archive '${id}' --yes --no-color`,
        'openspec validate --specs --strict --no-interactive --no-color',
    ].join('\n')

export const makeOpenSpec = (): Layer.Layer<Spec> =>
    Layer.succeed(Spec, {
        draft: (item) => ({
            directory: directoryOf(item),
            prompt: draftPrompt(item),
            brainstorm,
            review: review(item),
        }),
        revise: (item, feedback) => ({
            directory: directoryOf(item),
            prompt: revisionPrompt(item, feedback),
            brainstorm,
            review: review(item),
        }),
        check: (item) =>
            `openspec validate '${item.id}' --strict --json --no-interactive --no-color; validated=$?; printf '\\n\\036\\n'; openspec status --change '${item.id}' --json --no-color; status=$?; printf '\\n\\036\\n'; find '/work/${directoryOf(item)}' -type f -print0 && [ "$status" -eq 0 ] && exit "$validated"`,
        problems,
        repairPrompt,
        implementation: (id) => ({
            directory: `openspec/changes/${id}`,
            prompt: implementationPrompt(id),
            editable: ['tasks.md'],
        }),
        conformance: (id) => ({
            directory: `openspec/changes/${id}`,
            prompt: conformancePrompt(id),
        }),
        archive: (id) => ({
            directory: `openspec/changes/${id}`,
            command: archiveCommand(id),
            paths: ['openspec/'],
        }),
        scenarios: (id) => ({
            command: scenariosCommand(id),
            read: (output) => scenariosOf(id, output),
        }),
    })
