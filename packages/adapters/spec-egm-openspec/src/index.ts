import { Spec, SpecError, listProblems } from '@loopfab/contracts'
import type { CheckOutput, SpecProblem, WorkItem } from '@loopfab/contracts'
import { Effect, Layer, Option, Schema } from 'effect'

const SEPARATOR = '\u{1E}'
const OPEN_SPEC_PROPOSE = '/opt/loopfab/openspec-propose/SKILL.md'
const EGM = '/opt/loopfab/egm'
const EGM_RESOLVE = `${EGM}/skills/egm-resolve/SKILL.md`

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

const broken = (detail: string) => Effect.fail(new SpecError({ detail }))

const issuePath = (directory: string, path: string) =>
    path === '' || path === 'file' ? {} : { path: `${directory}/specs/${path}` }

const problems = (item: WorkItem, output: CheckOutput) =>
    Effect.suspend((): Effect.Effect<readonly SpecProblem[], SpecError> => {
        const parts = output.stdout.split(`\n${SEPARATOR}\n`)

        if (parts.length !== 2) {
            return broken('the OpenSpec check printed no separator')
        }

        const directory = directoryOf(item)
        const [validateText = '', statusText = ''] = parts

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
        const found = [...issues, ...missing]

        if (found.length === 0 && !change.valid) {
            return Effect.succeed([{ message: 'openspec validate reported the change invalid without issues' }])
        }

        return Effect.succeed(found)
    })

const draftPrompt = (item: WorkItem) => {
    const directory = directoryOf(item)

    return `You are the Elephant planner for OpenSpec change \`${item.id}\`.

Read \`${OPEN_SPEC_PROPOSE}\` for the OpenSpec artifact workflow. Use \`${EGM}/skills/egm-brainstorm/SKILL.md\` to clarify the problem and compare approaches, and \`${EGM}/skills/egm-draft/SKILL.md\` to develop the design. If Loopfab returns reviewer findings, use \`${EGM_RESOLVE}\` to assess and address them.

Loopfab integration:
- Follow the OpenSpec skill for artifact instructions and use the repository's configured schema. Write only under \`${directory}/\`; record EGM decisions in those artifacts, not in a separate brief, design draft, or review log.
- Use the interview instructions supplied by Loopfab for questions and scope decisions, not the skills' chat or section-approval steps. Carry the user's answers into the OpenSpec artifacts.
- Do not dispatch reviewers: Loopfab reviews the draft in fresh sessions. Do not implement, approve, apply, or archive the change.
- Before handing the draft back, run \`openspec validate ${item.id} --strict\` and check \`openspec status --change ${item.id}\` for missing artifacts.

Issue:

${item.body}`
}

const revisionPrompt = (item: WorkItem, feedback: string) => {
    const directory = directoryOf(item)

    return `You are the Elephant planner revising OpenSpec change \`${item.id}\` in \`${directory}/\`.

The change was published, and acting on it produced the feedback below. Read the change, then use \`${EGM_RESOLVE}\` to assess the feedback against the change, the current specs and the relevant source. Revise the artifacts where the feedback shows the change is wrong or incomplete. Keep agreed scope unless the user decides otherwise; if the feedback needs a scope decision, ask through Loopfab's interview instructions. Read \`${OPEN_SPEC_PROPOSE}\` for the OpenSpec artifact workflow.

Loopfab integration:
- Write only under \`${directory}/\`; record decisions in those artifacts.
- Do not dispatch reviewers: Loopfab reviews the revision in fresh sessions. Do not implement, approve, apply, or archive the change.
- Before handing the revision back, run \`openspec validate ${item.id} --strict\` and check \`openspec status --change ${item.id}\` for missing artifacts.

Feedback:

${feedback}

Issue:

${item.body}`
}

const reviewers = (item: WorkItem) => {
    const context = `Independently review \`${directoryOf(item)}/\` as a Goldfish against the current OpenSpec specs and relevant source. Do not implement or modify the repository. Use Loopfab's report instructions rather than writing an upstream review artifact.

Issue:

${item.body}`

    return [
        {
            id: 'behavior',
            prompt: `${context}\n\nRead \`${EGM}/agents/design_critic.md\` and \`${EGM}/resources/document_standards/feature-spec-standard.md\`. Apply the persona in REVIEW mode to the draft as a whole, focusing on intended behavior, missing scenarios, and scope.`,
        },
        {
            id: 'task-readiness',
            prompt: `${context}\n\nRead \`${EGM}/agents/implementation_readiness.md\` and \`${EGM}/resources/document_standards/implementation-readiness-standard.md\`. Apply them to the OpenSpec artifacts, focusing on codebase fit, feasibility, task ordering, and verification.`,
        },
    ]
}

const repairPrompt = (item: WorkItem, found: readonly SpecProblem[]) =>
    `The OpenSpec change \`${item.id}\` failed its check:

${listProblems(found)}

Fix these problems inside \`${directoryOf(item)}/\`, then run \`openspec validate ${item.id} --strict\` and \`openspec status --change ${item.id}\` again. Do not implement the change.`

const implementationPrompt = (id: string) =>
    `Implement the OpenSpec change \`${id}\` in \`openspec/changes/${id}/\`.

Read its proposal, design, spec deltas and tasks, and run \`openspec instructions apply --change ${id}\` for the apply guidance. Work through the tasks in order and tick each one in \`openspec/changes/${id}/tasks.md\` when it is done.

Do not change any other file in the change folder, and do not archive the change.`

export const makeOpenSpec = (): Layer.Layer<Spec> =>
    Layer.succeed(Spec, {
        draft: (item) => ({ directory: directoryOf(item), prompt: draftPrompt(item), reviewers: reviewers(item) }),
        revise: (item, feedback) => ({
            directory: directoryOf(item),
            prompt: revisionPrompt(item, feedback),
            reviewers: reviewers(item),
        }),
        check: (item) =>
            `openspec validate '${item.id}' --strict --json --no-interactive --no-color; printf '\\n\\036\\n'; openspec status --change '${item.id}' --json --no-color`,
        problems,
        repairPrompt,
        implementation: (id) => ({
            directory: `openspec/changes/${id}`,
            prompt: implementationPrompt(id),
            editable: ['tasks.md'],
        }),
    })
