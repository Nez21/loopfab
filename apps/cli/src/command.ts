import { readFile } from 'node:fs/promises'

import { Config, Console, Effect, Option } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import type { Prompt } from 'effect/cli'

import type { Ask } from './ask.ts'
import { Count, Seconds } from './config.ts'
import { Refused, RunEnded } from './errors.ts'
import { MAX_FEEDBACK_BYTES } from './feedback.ts'
import { API_KEY_ENV, BASE_URL_ENV } from './request.ts'
import { previewReview, reviewExitCode, reviewOutputLines, reviewResultLines, reviewWork } from './review.ts'
import type { Review } from './review.ts'
import { runIssue } from './run.ts'
import type { Build } from './run.ts'
import { DEFAULTS } from './settings.ts'
import { interviewSpec } from './spec.ts'
import type { SpecStation } from './spec.ts'
import { showStatus } from './status.ts'
import {
    archiveOutputLines,
    candidateLines,
    describeSpecOutcome,
    describeStepRun,
    exitCode,
    failureDetails,
    findingLines,
    planningLines,
    problemLines,
    questionLines,
    summary,
    workflowExitCode,
} from './summary.ts'
import { runWorkflow } from './workflow-run.ts'
import type { Archive, WorkflowResult } from './workflow-run.ts'

export interface Stations {
    readonly spec: SpecStation
    readonly build: Build
    readonly review: Review
    readonly archive: Archive
    readonly ask: Option.Option<Ask<Prompt.Environment>>
}

const fromEnv = (name: string, variable: string, description: string) =>
    Flag.String(name).pipe(
        Flag.withDescription(`${description} (env ${variable})`),
        Flag.withFallbackConfig(Config.String(variable)),
    )

const seconds = (name: string, description: string, fallback: number) =>
    Flag.Int(name).pipe(
        Flag.withSchema(Seconds),
        Flag.withDescription(`${description} (default ${fallback})`),
        Flag.optional,
    )

const count = (name: string, description: string, fallback: number) =>
    Flag.Int(name).pipe(
        Flag.withSchema(Count),
        Flag.withDescription(`${description} (default ${fallback})`),
        Flag.optional,
    )

const agentFlags = {
    issue: Argument.String('issue').pipe(Argument.withDescription('Markdown issue file')),
    agentTimeout: seconds('agent-timeout', 'Agent turn timeout in seconds', DEFAULTS.agentTimeoutSeconds),
    baseUrl: fromEnv('base-url', BASE_URL_ENV, 'Responses API base URL').pipe(
        Flag.withDefault('https://api.openai.com/v1'),
    ),
    model: fromEnv('model', 'LOOPFAB_MODEL', 'Model name').pipe(Flag.optional),
    agentImage: fromEnv('agent-image', 'LOOPFAB_AGENT_IMAGE', 'Agent image digest reference').pipe(Flag.optional),
    checkImage: Flag.String('check-image').pipe(
        Flag.withDescription('Check image digest reference, defaults to the agent image'),
        Flag.optional,
    ),
    dns: Flag.String('dns').pipe(Flag.withDescription('Guest DNS resolver IP address'), Flag.optional),
    dnsAllowPrivate: Flag.Boolean('dns-allow-private').pipe(
        Flag.withDescription('Accept private addresses from the --dns resolver'),
        Flag.withDefault(false),
    ),
}

interface AgentFlags {
    readonly issue: string
    readonly agentTimeout: Option.Option<number>
    readonly baseUrl: string
    readonly model: Option.Option<string>
    readonly agentImage: Option.Option<string>
    readonly checkImage: Option.Option<string>
    readonly dns: Option.Option<string>
    readonly dnsAllowPrivate: boolean
}

const agentRequest = Effect.fnUntraced(function* (flags: AgentFlags) {
    const key = yield* Config.option(Config.Redacted(API_KEY_ENV))

    return {
        cwd: process.cwd(),
        issue: flags.issue,
        baseUrl: flags.baseUrl,
        model: flags.model,
        key,
        agentImage: flags.agentImage,
        checkImage: flags.checkImage,
        agentTimeoutSeconds: flags.agentTimeout,
        dns: flags.dns,
        dnsAllowPrivate: flags.dnsAllowPrivate,
    }
})

const endRefused = (refused: Refused) =>
    Console.error(`refused: ${refused.reason}`).pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))))

const finish = Effect.fnUntraced(function* (id: string, code: number) {
    yield* Console.log(`show: loopfab status ${id}`)

    if (code !== 0) {
        return yield* new RunEnded({ code })
    }
})

const readAnswers = (path: Option.Option<string>): Effect.Effect<Option.Option<string>, Refused> =>
    Option.match(path, {
        onNone: () => Effect.succeed(Option.none<string>()),
        onSome: (file) =>
            Effect.tryPromise({
                try: () => readFile(file, 'utf8'),
                catch: () => new Refused({ reason: `cannot read answers file ${file}` }),
            }).pipe(Effect.map(Option.some)),
    })

const readFeedback = (path: Option.Option<string>): Effect.Effect<Option.Option<string>, Refused> =>
    Option.match(path, {
        onNone: () => Effect.succeed(Option.none<string>()),
        onSome: (file) =>
            Effect.tryPromise({
                try: () => readFile(file, 'utf8'),
                catch: () => new Refused({ reason: `cannot read feedback file ${file}` }),
            }).pipe(
                Effect.flatMap((text) => {
                    if (text.trim() === '') {
                        return Effect.fail(new Refused({ reason: `feedback file ${file} is empty` }))
                    }

                    if (Buffer.byteLength(text) > MAX_FEEDBACK_BYTES) {
                        return Effect.fail(
                            new Refused({ reason: `feedback file ${file} is larger than ${MAX_FEEDBACK_BYTES} bytes` }),
                        )
                    }

                    return Effect.succeed(Option.some(text))
                }),
            ),
    })

const printAll = (print: (line: string) => Effect.Effect<void>, lines: readonly string[]) =>
    Effect.forEach(lines, (line) => print(line), { discard: true })

const lastStep = (result: WorkflowResult) => {
    switch (result._tag) {
        case 'paused': {
            return Option.some(result.last)
        }

        case 'ended': {
            return result.last
        }

        case 'failed':

        case 'awaiting-approval': {
            return Option.none()
        }
    }
}

const stepDetails = (result: WorkflowResult, command: string): string[] => {
    const found = lastStep(result)

    if (Option.isNone(found)) {
        return []
    }

    const last = found.value

    if (last.stage === 'archive') {
        return [describeStepRun(last), ...archiveOutputLines(last.outcome)]
    }

    if (last.stage === 'review') {
        return [describeStepRun(last), ...reviewResultLines(last.outcome)]
    }

    if (last.stage !== 'spec') {
        return [describeStepRun(last)]
    }

    const { outcome } = last

    switch (outcome._tag) {
        case 'questions': {
            return [
                describeStepRun(last),
                ...planningLines(outcome.planning),
                ...questionLines(outcome.questions),
                `answer: write the answers to a file and run \`${command} --answers <file>\``,
            ]
        }

        case 'check-failed': {
            return [describeStepRun(last), ...problemLines(outcome.problems)]
        }

        case 'review-failed': {
            return [describeStepRun(last), ...findingLines(outcome)]
        }

        default: {
            return [describeStepRun(last)]
        }
    }
}

export const makeCli = (stations: Stations) => {
    const spec = Command.make(
        'spec',
        {
            ...agentFlags,
            checkTimeout: seconds('check-timeout', 'Spec check timeout in seconds', DEFAULTS.specCheckTimeoutSeconds),
            maxRepairs: count('max-repairs', 'Repair turns allowed after a failed spec check', DEFAULTS.maxRepairs),
            maxQuestionRounds: count(
                'max-question-rounds',
                'Rounds of questions the agent may ask',
                DEFAULTS.maxQuestionRounds,
            ),
            review: Flag.Boolean('review').pipe(
                Flag.withDescription('Run the final EGM review after validation'),
                Flag.withDefault(false),
            ),
            answers: Flag.String('answers').pipe(
                Flag.withDescription('File with answers to the pending questions'),
                Flag.optional,
            ),
        },
        Effect.fn(function* (flags) {
            const request = yield* agentRequest(flags)
            const answers = yield* readAnswers(flags.answers).pipe(Effect.catchTag('Refused', endRefused))
            const ran = yield* interviewSpec(
                {
                    ...request,
                    checkTimeoutSeconds: flags.checkTimeout,
                    maxRepairs: flags.maxRepairs,
                    maxQuestionRounds: flags.maxQuestionRounds,
                    ...(flags.review && { finalReview: true as const }),
                    answers,
                },
                stations.spec,
                stations.ask,
            ).pipe(Effect.catchTag('Refused', endRefused))
            const { result } = ran
            const selection = ran.finalReview ? ' --review' : ''
            const command = `loopfab spec ${flags.issue}${selection}`

            if (result._tag === 'failed') {
                yield* printAll(Console.error, [
                    ...failureDetails('spec', result.failure),
                    `rerun \`${command}\` to continue`,
                ])

                return yield* finish(ran.id, exitCode(result))
            }

            const { outcome } = result
            yield* Console.log(describeSpecOutcome(outcome))

            switch (outcome._tag) {
                case 'questions': {
                    yield* printAll(Console.log, [
                        ...planningLines(outcome.planning),
                        ...questionLines(outcome.questions),
                        `answer: write the answers to a file and run \`${command} --answers <file>\``,
                    ])
                    break
                }

                case 'check-failed': {
                    yield* printAll(Console.log, problemLines(outcome.problems))
                    break
                }

                case 'review-failed': {
                    yield* printAll(Console.log, findingLines(outcome))
                    break
                }

                case 'quota': {
                    yield* Console.log(`paused: rerun \`${command}\` to continue`)
                    break
                }

                case 'planning-failed': {
                    yield* Console.log(
                        'Planning did not complete: confirm readiness and alignment, and check that every required Goldfish can return a report.',
                    )
                    break
                }

                default: {
                    break
                }
            }

            return yield* finish(ran.id, exitCode(result))
        }),
    ).pipe(Command.withDescription('Draft or continue the spec for an issue file'))

    const build = Command.make(
        'build',
        {
            ...agentFlags,
            check: Flag.String('check').pipe(
                Flag.withDescription('Shell command that checks the candidate'),
                Flag.optional,
            ),
            checkTimeout: seconds('check-timeout', 'Check timeout in seconds', DEFAULTS.buildCheckTimeoutSeconds),
            maxRepairs: count('max-repairs', 'Repair turns allowed after a failed check', DEFAULTS.maxRepairs),
            feedback: Flag.String('feedback').pipe(
                Flag.withDescription('File with feedback to build on the published build'),
                Flag.optional,
            ),
        },
        Effect.fn(function* (flags) {
            const feedback = yield* readFeedback(flags.feedback).pipe(Effect.catchTag('Refused', endRefused))
            const ran = yield* runIssue(
                {
                    ...(yield* agentRequest(flags)),
                    check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                    maxRepairs: flags.maxRepairs,
                    feedback,
                },
                stations.build,
            ).pipe(Effect.catchTag('Refused', endRefused))

            const feedbackFlag = Option.match(flags.feedback, {
                onNone: () => '',
                onSome: (file) => ` --feedback ${file}`,
            })
            const rerun = `rerun \`loopfab build ${flags.issue}${feedbackFlag}\` to continue`

            if (ran.result._tag === 'failed') {
                yield* printAll(Console.error, [...failureDetails('build', ran.result.failure), rerun])
            } else {
                const { outcome } = ran.result
                yield* Console.log(summary(ran.result))
                yield* printAll(Console.log, candidateLines(outcome.candidates, outcome._tag === 'published'))

                if (outcome._tag === 'quota') {
                    yield* Console.log(`paused: ${rerun}`)
                }
            }

            return yield* finish(ran.id, exitCode(ran.result))
        }),
    ).pipe(Command.withDescription('Run or continue the build for an issue file'))

    const run = Command.make(
        'run',
        {
            workflow: Argument.String('workflow').pipe(Argument.withDescription('Workflow name')),
            ...agentFlags,
            check: Flag.String('check').pipe(
                Flag.withDescription('Shell command that checks build candidates'),
                Flag.optional,
            ),
            checkTimeout: seconds('check-timeout', 'Build check timeout in seconds', DEFAULTS.buildCheckTimeoutSeconds),
            answers: Flag.String('answers').pipe(
                Flag.withDescription('File with answers to the pending questions'),
                Flag.optional,
            ),
        },
        Effect.fn(function* (flags) {
            const request = yield* agentRequest(flags)
            const answers = yield* readAnswers(flags.answers).pipe(Effect.catchTag('Refused', endRefused))
            const command = `loopfab run ${flags.workflow} ${flags.issue}`
            const rerun = `rerun \`${command}\` to continue`
            const ran = yield* runWorkflow(
                {
                    ...request,
                    workflow: flags.workflow,
                    check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                    answers,
                },
                { build: stations.build, spec: stations.spec, archive: stations.archive, review: stations.review },
                stations.ask,
            ).pipe(
                Effect.catchTags({
                    Refused: endRefused,
                    StageFailure: (failure) =>
                        printAll(Console.error, [...failureDetails('workflow', failure), rerun]).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )
            const { result } = ran

            switch (result._tag) {
                case 'failed': {
                    yield* printAll(Console.error, [...failureDetails(`step ${result.step}`, result.failure), rerun])
                    break
                }

                case 'paused': {
                    yield* printAll(Console.log, stepDetails(result, command))

                    if (result.last.outcome._tag === 'quota') {
                        yield* Console.log(`paused: ${rerun}`)
                    }

                    break
                }

                case 'awaiting-approval': {
                    yield* printAll(Console.log, [
                        `step ${result.step} (approval): waiting for approval of ${result.branch} at ${result.commit}`,
                        `approve: write \`yes\` to a file, or the reasons to reject, and run \`${command} --answers <file>\``,
                    ])
                    break
                }

                case 'ended': {
                    yield* printAll(Console.log, [
                        ...stepDetails(result, command),
                        `workflow ${ran.workflow} ${result.end}${result.note === undefined ? '' : `: ${result.note}`}`,
                    ])
                    break
                }
            }

            return yield* finish(ran.id, workflowExitCode(result))
        }),
    ).pipe(Command.withDescription('Run or continue a workflow for an issue file'))

    const status = Command.make(
        'status',
        { id: Argument.String('id').pipe(Argument.withDescription('Run ID'), Argument.optional) },
        Effect.fn(function* ({ id }) {
            const lines = yield* showStatus(process.cwd(), id).pipe(
                Effect.catchTags({
                    Refused: endRefused,
                    UnknownRun: (unknown) =>
                        Console.error(`no run recorded for ${unknown.id}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )

            yield* printAll(Console.log, lines)
        }),
    ).pipe(Command.withDescription('Show recorded runs of every stage'))

    const review = Command.make(
        'review',
        {
            id: Argument.String('id').pipe(Argument.withDescription('Work item ID of a published build')),
            preview: Flag.Boolean('preview').pipe(
                Flag.withDescription('Print the review plan without running a reviewer'),
                Flag.withDefault(false),
            ),
            rounds: Flag.Int('rounds').pipe(
                Flag.withSchema(Seconds),
                Flag.withDescription(`Review rounds per group (default ${DEFAULTS.reviewRounds})`),
                Flag.optional,
            ),
            agentTimeout: agentFlags.agentTimeout,
            baseUrl: agentFlags.baseUrl,
            model: agentFlags.model,
            agentImage: agentFlags.agentImage,
            dns: agentFlags.dns,
            dnsAllowPrivate: agentFlags.dnsAllowPrivate,
        },
        Effect.fn(function* (flags) {
            if (flags.preview) {
                const lines = yield* previewReview(process.cwd(), flags.id).pipe(Effect.catchTag('Refused', endRefused))

                return yield* printAll(Console.log, lines)
            }

            const key = yield* Config.option(Config.Redacted(API_KEY_ENV))
            const result = yield* reviewWork(
                {
                    cwd: process.cwd(),
                    id: flags.id,
                    baseUrl: flags.baseUrl,
                    key,
                    model: flags.model,
                    agentImage: flags.agentImage,
                    agentTimeoutSeconds: flags.agentTimeout,
                    dns: flags.dns,
                    dnsAllowPrivate: flags.dnsAllowPrivate,
                    rounds: flags.rounds,
                },
                stations.review,
            ).pipe(
                Effect.catchTags({
                    Refused: endRefused,
                    StageFailure: (failure) =>
                        printAll(Console.error, [
                            ...failureDetails('review', failure),
                            `rerun \`loopfab review ${flags.id}\` to continue`,
                        ]).pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 1 })))),
                }),
            )

            yield* printAll(Console.log, reviewOutputLines(result.id, result.outcome))

            if (result.outcome._tag === 'quota') {
                yield* Console.log(`paused: rerun \`loopfab review ${result.id}\` to continue`)
            }

            yield* finish(result.id, reviewExitCode(result.outcome))
        }),
    ).pipe(Command.withDescription('Review the code of a published build, or preview the review plan'))

    return Command.make('loopfab').pipe(Command.withSubcommands([run, spec, build, review, status]))
}
