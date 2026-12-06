import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { BASE_REF, COMMIT_ID, fetchArgs, fromSandbox, git, makeCommit } from '@loopfab/attempt'
import type { AttemptInput } from '@loopfab/attempt'
import { Agent } from '@loopfab/contracts'
import type { SpecDraft } from '@loopfab/contracts'
import { Sandbox, WORK, exportFile, stopGuestProcesses } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Context, Effect, Layer, Option, Schema } from 'effect'

const REPORT_FILE = '/tmp/loopfab-review.json'
const REPORT_LIMIT = 64 * 1024
const REVIEWER_ID = /^[a-z0-9][a-z0-9-]{0,24}$/
const ReviewerId = Schema.String.check(Schema.isPattern(REVIEWER_ID))
const Text = (maxLength: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(maxLength))
const Finding = Schema.Struct({
    severity: Schema.Literals(['blocker', 'major', 'nit']),
    location: Text(500),
    message: Text(2000),
    scopeQuestion: Schema.optionalKey(Text(1000)),
})
const Report = Schema.Struct({ findings: Schema.Array(Finding).check(Schema.isMaxLength(20)) })
export const Review = Schema.Struct({
    tree: Schema.String.check(Schema.isPattern(COMMIT_ID)),
    reviewer: ReviewerId,
    result: Schema.Union([
        Schema.TaggedStruct('complete', { findings: Report.fields.findings }),
        Schema.TaggedStruct('incomplete', { reason: Schema.Literal('report') }),
    ]),
})
export type Review = typeof Review.Type

type Reviewer = NonNullable<SpecDraft['reviewers']>[number]

export const validReviewers = (reviewers: readonly Reviewer[]) => {
    const ids = new Set<string>()

    for (const { id } of reviewers) {
        if (!REVIEWER_ID.test(id) || ids.has(id)) {
            return false
        }

        ids.add(id)
    }

    return true
}

export const reviewWorkspace = Effect.fnUntraced(function* (
    input: AttemptInput,
    directory: string,
    source: string,
    tree: string,
) {
    const snapshot = yield* makeCommit('check', input, source, tree, 'Loopfab review snapshot')
    const workspace = join(directory, 'review-workspace')
    yield* git('check', directory, 'init-review-workspace', [
        'init',
        '--template=',
        `--object-format=${input.base.length === 40 ? 'sha1' : 'sha256'}`,
        workspace,
    ])
    yield* git('check', workspace, 'seed-review-workspace', fetchArgs(source, `${snapshot}:${BASE_REF}`))
    yield* git('check', workspace, 'checkout-review-workspace', ['checkout', '--quiet', '--detach', snapshot])

    return workspace
})

export const runReview = Effect.fnUntraced(function* (
    input: AttemptInput,
    directory: string,
    workspace: string,
    tree: string,
    reviewer: Reviewer,
) {
    const sandbox = yield* Sandbox

    return yield* Effect.scoped(
        Effect.gen(function* () {
            const vm = yield* sandbox
                .create({
                    ...input.agentVm,
                    label: `review-${reviewer.id}`,
                    mounts: [{ host: workspace, guest: WORK }],
                })
                .pipe(Effect.mapError(fromSandbox('check', 'create-review-vm')))
            const agent = Context.get(yield* Layer.build(input.bindAgent(vm)), Agent)
            const turn = yield* Effect.result(
                agent.run(
                    `${reviewer.prompt}\n\nThe repository is mounted read-only at ${WORK}. Write only the report to ${REPORT_FILE}, then end your turn. Write a JSON object with a "findings" array (at most 20 entries). Each entry has "severity" ("blocker", "major", or "nit"), "location" (affected file/range or subsystem), and "message" (the problem and actionable recommendation). Include "scopeQuestion" only if resolving a blocker or major requires a user decision about scope; phrase it as a question for the user. If there are no findings, write {"findings":[]}.`,
                ),
            )

            if (turn._tag === 'Failure') {
                const failure = turn.failure

                return failure._tag === 'quota'
                    ? ({ _tag: 'quota' } as const)
                    : ({
                          _tag: 'agent-error',
                          reason: failure.reason,
                          ...(failure.exitCode !== undefined && { exitCode: failure.exitCode }),
                      } as const)
            }

            yield* stopGuestProcesses(vm).pipe(Effect.mapError(fromSandbox('check', 'stop-review-processes')))
            const report = yield* readReport(vm, join(directory, `review-${reviewer.id}.json`))
            const review: Review = {
                tree,
                reviewer: reviewer.id,
                result: Option.match(report, {
                    onNone: () => ({ _tag: 'incomplete', reason: 'report' }) as const,
                    onSome: ({ findings }) => ({ _tag: 'complete', findings }) as const,
                }),
            }

            return { _tag: 'reviewed', review } as const
        }),
    )
})

const readReport = (vm: Vm, hostPath: string) =>
    exportFile(vm, { guestPath: REPORT_FILE, hostPath, maxBytes: REPORT_LIMIT }).pipe(
        Effect.andThen(Effect.tryPromise(() => readFile(hostPath, 'utf8'))),
        Effect.flatMap((text) =>
            Schema.decodeUnknownEffect(Schema.fromJsonString(Report))(text, { onExcessProperty: 'error' }),
        ),
        Effect.map(Option.some),
        Effect.catch((error) =>
            error._tag === 'RuntimeFailure' || error._tag === 'InvalidSpec'
                ? Effect.fail(fromSandbox('check', 'export-review-report')(error))
                : Effect.succeed(Option.none()),
        ),
    )
