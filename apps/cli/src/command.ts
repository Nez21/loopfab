import { readFile } from 'node:fs/promises'

import { Config, Console, Effect, Option } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import type { Prompt } from 'effect/cli'

import { redirectAsk } from './ask.ts'
import type { Ask } from './ask.ts'
import { Count, Seconds } from './config.ts'
import { Refused, RunEnded } from './errors.ts'
import { defaultWriter, output, runWithOutput } from './output.ts'
import type { AgentRequest } from './request.ts'
import { BASE_URL_ENV } from './request.ts'
import { shellCommand } from './rerun.ts'
import { reviewPreview, reviewExitCode, reviewOutputLines, reviewResultLines, reviewWork } from './review.ts'
import type { Review } from './review.ts'
import { runIssue } from './run.ts'
import type { Build } from './run.ts'
import { DEFAULTS } from './settings.ts'
import { interviewSpec } from './spec.ts'
import type { SpecStation } from './spec.ts'
import { showStatus } from './status.ts'
import {
    describeSpecOutcome,
    archiveOutputLines,
    describeStepRun,
    exitCode,
    failureDetails,
    labelLines,
    planningLines,
    findingLines,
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

const jsonFlag = Flag.Boolean('json').pipe(Flag.withDescription('Stream events as JSON Lines'), Flag.withDefault(false))

const agentFlags = {
    json: jsonFlag,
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

const agentRequest = (flags: AgentFlags, key: AgentRequest['key']) => {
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
}

const endRefused = (refused: Refused, workItem?: string) =>
    output
        .error(`refused: ${refused.reason}`)
        .pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 2, ...(workItem !== undefined && { workItem }) }))))

const finish = Effect.fnUntraced(function* (id: string, code: number, outcome: string, rerunArgs?: readonly string[]) {
    yield* output.log(`show: loopfab status ${id}`)

    return { workItem: id, exitCode: code, outcome, ...(rerunArgs !== undefined && { rerunArgs }) }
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

const printAll = <A>(print: (line: A) => Effect.Effect<void>, lines: readonly A[]) =>
    Effect.forEach(lines, (line) => print(line), { discard: true })

const rerunHint =
    (prefix: string, args: readonly string[], suffix = '') =>
    (protect: (text: string) => string) => {
        const command = shellCommand(args, protect)

        return command === undefined
            ? 'The rerun command cannot be shown exactly.'
            : protect(prefix) + '`' + command + '`' + protect(suffix)
    }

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

const stepDetails = (result: WorkflowResult, answerArgs: readonly string[]) => {
    const found = lastStep(result)

    if (Option.isNone(found)) {
        return []
    }

    const last = found.value

    if (last.stage === 'archive') {
        return [describeStepRun(last), ...archiveOutputLines(last.outcome).map((line) => labelLines(line, last.step))]
    }

    if (last.stage === 'review') {
        return [describeStepRun(last), ...reviewResultLines(last.outcome).map((line) => labelLines(line, last.step))]
    }

    if (last.stage !== 'spec') {
        return [describeStepRun(last)]
    }

    const { outcome } = last

    switch (outcome._tag) {
        case 'questions': {
            return [
                describeStepRun(last),
                ...planningLines(outcome.planning, last.step),
                ...questionLines(outcome.questions, last.step),
                rerunHint('answer: write the answers to a file and run ', answerArgs),
            ]
        }

        case 'check-failed': {
            return [describeStepRun(last), ...problemLines(outcome.problems).map((line) => labelLines(line, last.step))]
        }

        case 'review-failed': {
            return [describeStepRun(last), ...findingLines(outcome).map((line) => labelLines(line, last.step))]
        }

        default: {
            return [describeStepRun(last)]
        }
    }
}

export const makeCli = (stations: Stations, write = defaultWriter, argv = process.argv.slice(2)) => {
    const args = ['loopfab', ...argv]

    const answerArgs = (hasAnswers: boolean) => {
        if (hasAnswers) {
            return args
        }

        const separator = args.indexOf('--')
        const position = separator === -1 ? args.length : separator

        return [...args.slice(0, position), '--answers', '<file>', ...args.slice(position)]
    }

    const rerun = rerunHint('rerun ', args, ' to continue')
    const paused = rerunHint('paused: rerun ', args, ' to continue')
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
        (flags) =>
            runWithOutput(flags.json, 'spec', write, (key, beginShutdown) =>
                Effect.gen(function* () {
                    const request = agentRequest(flags, key)
                    const answers = yield* readAnswers(flags.answers).pipe(
                        Effect.catchTag('Refused', (refused) =>
                            beginShutdown.pipe(Effect.andThen(endRefused(refused))),
                        ),
                    )
                    const specRequest = {
                        ...request,
                        json: flags.json,
                        checkTimeoutSeconds: flags.checkTimeout,
                        maxRepairs: flags.maxRepairs,
                        maxQuestionRounds: flags.maxQuestionRounds,
                        ...(flags.review && { finalReview: true as const }),
                        answers,
                    }
                    const ran = yield* interviewSpec(
                        specRequest,
                        stations.spec,
                        redirectAsk(stations.ask, flags.json),
                        args,
                    ).pipe(
                        Effect.catchTag('Refused', (refused) =>
                            beginShutdown.pipe(Effect.andThen(endRefused(refused))),
                        ),
                    )
                    const { result } = ran
                    yield* beginShutdown

                    if (result._tag === 'failed') {
                        yield* printAll(output.error, [...failureDetails('spec', result.failure), rerun])

                        return yield* finish(ran.id, exitCode(result), result._tag)
                    }

                    const { outcome } = result
                    yield* output.log(describeSpecOutcome(outcome))

                    switch (outcome._tag) {
                        case 'questions': {
                            yield* printAll(output.log, [
                                ...planningLines(outcome.planning, 'spec'),
                                ...questionLines(outcome.questions, 'spec'),
                                rerunHint(
                                    'answer: write the answers to a file and run ',
                                    answerArgs(Option.isSome(flags.answers)),
                                ),
                            ])
                            break
                        }

                        case 'check-failed': {
                            yield* printAll(
                                output.log,
                                problemLines(outcome.problems).map((line) => labelLines(line, 'spec')),
                            )
                            break
                        }

                        case 'review-failed': {
                            yield* printAll(
                                output.log,
                                findingLines(outcome).map((line) => labelLines(line, 'spec')),
                            )
                            break
                        }

                        case 'quota': {
                            yield* output.log(paused)
                            break
                        }

                        case 'planning-failed': {
                            yield* output.log(
                                'Planning did not complete: confirm readiness and alignment, and check that every required Goldfish can return a report.',
                            )
                            break
                        }

                        default: {
                            break
                        }
                    }

                    return yield* finish(
                        ran.id,
                        exitCode(result),
                        outcome._tag,
                        outcome._tag === 'quota' || outcome._tag === 'questions' ? args : undefined,
                    )
                }),
            ),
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
        },
        (flags) =>
            runWithOutput(flags.json, 'build', write, (key, beginShutdown) =>
                Effect.gen(function* () {
                    const ran = yield* runIssue(
                        {
                            ...agentRequest(flags, key),
                            check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                            maxRepairs: flags.maxRepairs,
                        },
                        stations.build,
                    ).pipe(
                        Effect.catchTag('Refused', (refused) =>
                            beginShutdown.pipe(Effect.andThen(endRefused(refused))),
                        ),
                    )

                    yield* beginShutdown

                    if (ran.result._tag === 'failed') {
                        yield* printAll(output.error, [...failureDetails('build', ran.result.failure), rerun])
                    } else {
                        yield* output.log(summary(ran.result))

                        if (ran.result.outcome._tag === 'quota') {
                            yield* output.log(paused)
                        }
                    }

                    return yield* finish(
                        ran.id,
                        exitCode(ran.result),
                        ran.result._tag === 'finished' ? ran.result.outcome._tag : ran.result._tag,
                        ran.result._tag === 'finished' && ran.result.outcome._tag === 'quota' ? args : undefined,
                    )
                }),
            ),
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
        (flags) =>
            runWithOutput(flags.json, 'run', write, (key, beginShutdown) =>
                Effect.gen(function* () {
                    const request = agentRequest(flags, key)
                    const answers = yield* readAnswers(flags.answers).pipe(
                        Effect.catchTag('Refused', (refused) =>
                            beginShutdown.pipe(Effect.andThen(endRefused(refused))),
                        ),
                    )
                    const workflowRequest = {
                        ...request,
                        json: flags.json,
                        workflow: flags.workflow,
                        check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                        answers,
                    }
                    const ran = yield* runWorkflow(
                        workflowRequest,
                        {
                            build: stations.build,
                            spec: stations.spec,
                            archive: stations.archive,
                            review: stations.review,
                        },
                        redirectAsk(stations.ask, flags.json),
                        args,
                    ).pipe(
                        Effect.catchTags({
                            Refused: (refused) => beginShutdown.pipe(Effect.andThen(endRefused(refused))),
                            WorkflowSaveFailure: ({ workItem, failure }) =>
                                beginShutdown
                                    .pipe(
                                        Effect.andThen(
                                            printAll(output.error, [...failureDetails('workflow', failure), rerun]),
                                        ),
                                    )
                                    .pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 1, workItem })))),
                        }),
                    )
                    const { result } = ran
                    const answersHint = answerArgs(Option.isSome(flags.answers))
                    yield* beginShutdown

                    switch (result._tag) {
                        case 'failed': {
                            yield* printAll(output.error, [
                                ...failureDetails(`step ${result.step}`, result.failure),
                                rerun,
                            ])
                            break
                        }

                        case 'paused': {
                            yield* printAll(output.log, stepDetails(result, answersHint))

                            if (result.last.outcome._tag === 'quota') {
                                yield* output.log(paused)
                            }

                            break
                        }

                        case 'awaiting-approval': {
                            yield* printAll(output.log, [
                                `step ${result.step} (approval): waiting for approval of ${result.branch} at ${result.commit}`,
                                rerunHint(
                                    'approve: write `yes` to a file, or the reasons to reject, and run ',
                                    answersHint,
                                ),
                            ])
                            break
                        }

                        case 'ended': {
                            yield* printAll(output.log, [
                                ...stepDetails(result, answersHint),
                                `workflow ${ran.workflow} ${result.end}${result.note === undefined ? '' : `: ${result.note}`}`,
                            ])
                            break
                        }
                    }

                    return yield* finish(
                        ran.id,
                        workflowExitCode(result),
                        result._tag === 'ended' ? result.end : result._tag,
                        result._tag === 'paused' || result._tag === 'awaiting-approval' ? args : undefined,
                    )
                }),
            ),
    ).pipe(Command.withDescription('Run or continue a workflow for an issue file'))

    const status = Command.make(
        'status',
        { id: Argument.String('id').pipe(Argument.withDescription('Run ID'), Argument.optional) },
        Effect.fn(function* ({ id }) {
            const lines = yield* showStatus(process.cwd(), id).pipe(
                Effect.catchTags({
                    Refused: (refused) => endRefused(refused),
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
            json: jsonFlag,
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
        (flags) =>
            runWithOutput(flags.json, 'review', write, (key, beginShutdown) =>
                Effect.gen(function* () {
                    if (flags.preview) {
                        const { lines, plan } = yield* reviewPreview(process.cwd(), flags.id).pipe(
                            Effect.catchTag('Refused', (refused) =>
                                beginShutdown.pipe(Effect.andThen(endRefused(refused, flags.id))),
                            ),
                        )

                        yield* beginShutdown
                        yield* printAll(output.log, lines)

                        return { workItem: flags.id, exitCode: 0, outcome: 'preview', preview: plan }
                    }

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
                            Refused: (refused) => beginShutdown.pipe(Effect.andThen(endRefused(refused, flags.id))),
                            StageFailure: (failure) =>
                                beginShutdown.pipe(
                                    Effect.andThen(
                                        printAll(output.error, [...failureDetails('review', failure), rerun]),
                                    ),
                                    Effect.andThen(Effect.fail(new RunEnded({ code: 1, workItem: flags.id }))),
                                ),
                        }),
                    )

                    yield* beginShutdown
                    yield* printAll(output.log, reviewOutputLines(result.id, result.outcome))

                    if (result.outcome._tag === 'quota') {
                        yield* output.log(paused)
                    }

                    return yield* finish(
                        result.id,
                        reviewExitCode(result.outcome),
                        result.outcome._tag,
                        result.outcome._tag === 'quota' ? args : undefined,
                    )
                }),
            ),
    ).pipe(Command.withDescription('Review the code of a published build, or preview the review plan'))

    return Command.make('loopfab').pipe(Command.withSubcommands([run, spec, build, review, status]))
}
