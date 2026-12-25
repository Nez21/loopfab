import { readFile } from 'node:fs/promises'

import { EFFORT_MODES } from '@loopfab/review'
import { Config, Effect, Option } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'
import type { Prompt } from 'effect/cli'

import { redirectAsk } from './ask.ts'
import type { Ask } from './ask.ts'
import { refuseOverrides, runBench } from './bench.ts'
import { comparisonLines, planLines, readResults } from './benchmark-results.ts'
import { loadBenchmark } from './benchmarks.ts'
import { Count, Seconds } from './config-fields.ts'
import { Refused, RunEnded } from './errors.ts'
import { showEvidence } from './evidence.ts'
import { MAX_FEEDBACK_BYTES } from './feedback.ts'
import { defaultWriter, output, runWithOutput, shieldLines, writeDiagnostic } from './output.ts'
import type { Protect } from './output.ts'
import type { AgentRequest } from './request.ts'
import { BASE_URL_ENV } from './request.ts'
import { insertFlags, shellCommand, withAnswersPlaceholder } from './rerun.ts'
import { reviewPreview, reviewExitCode, reviewOutputLines, reviewResultLines, reviewWork } from './review.ts'
import type { Review } from './review.ts'
import { runIssue } from './run.ts'
import type { Build } from './run.ts'
import { scoreOutcome, scoreWork } from './score.ts'
import type { Score, ScorerResult } from './score.ts'
import { isPassing } from './scores.ts'
import { DEFAULTS } from './settings.ts'
import { interviewSpec } from './spec.ts'
import type { SpecStation } from './spec.ts'
import { showStats } from './stats.ts'
import { showStatus } from './status.ts'
import {
    failedOutputLines,
    candidateLines,
    describeSpecOutcome,
    describeStepRun,
    exitCode,
    failureDetails,
    labelLines,
    findingLines,
    planningLines,
    problemLines,
    questionLines,
    summary,
    workflowExitCode,
} from './summary.ts'
import { showTranscripts } from './transcript-view.ts'
import { verifyResultLines, verifyExitCode, verifyOutputLines, verifyWork } from './verify.ts'
import type { Verify } from './verify.ts'
import { DIAGRAM_THEMES } from './workflow-diagram.ts'
import { runWorkflow } from './workflow-run.ts'
import type { Archive, Script, WorkflowResult } from './workflow-run.ts'
import { checkWorkflows, listWorkflows, showWorkflow } from './workflow-tools.ts'

export interface Stations {
    readonly spec: SpecStation
    readonly build: Build
    readonly review: Review
    readonly archive: Archive
    readonly script: Script
    readonly score: Score
    readonly verify: Verify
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

const hostFlags = {
    json: jsonFlag,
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
    dns: fromEnv('dns', 'LOOPFAB_DNS', 'Guest DNS resolver IP address').pipe(Flag.optional),
    dnsAllowPrivate: Flag.Boolean('dns-allow-private').pipe(
        Flag.withDescription('Accept private addresses from the --dns resolver (env LOOPFAB_DNS_ALLOW_PRIVATE)'),
        Flag.withFallbackConfig(Config.Boolean('LOOPFAB_DNS_ALLOW_PRIVATE')),
        Flag.withDefault(false),
    ),
}

const agentFlags = {
    ...hostFlags,
    issue: Argument.String('issue').pipe(Argument.withDescription('Markdown issue file')),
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

const scoreLines = (result: ScorerResult, protect: Protect): string => {
    if (result._tag === 'scored') {
        const { entry, storeProblem } = result

        return [
            protect(
                `${entry.scorer}: ${entry.label} (score ${entry.score}, ${isPassing(entry) ? 'passing' : 'not passing'})`,
            ),
            ...protect(entry.reason)
                .split('\n')
                .map((line) => `  ${line}`),
            ...(storeProblem === undefined ? [] : [`  not stored: ${protect(storeProblem)}`]),
        ].join('\n')
    }

    return result._tag === 'quota'
        ? `${result.scorer}: quota reached; score the rest later with ${result.remaining.map((name) => `--scorer ${name}`).join(' ')}`
        : `${result.scorer}: not scored: ${protect(result.reason)}`
}

const endRefused = (refused: Refused, workItem = refused.workItem) =>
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

const printAll = <A>(print: (line: A) => Effect.Effect<void>, lines: readonly A[]) =>
    Effect.forEach(lines, (line) => print(line), { discard: true })

const rerunHint =
    (prefix: string, args: readonly string[], suffix = '') =>
    (protect: (text: string) => string) => {
        const command = shellCommand(args, protect)

        return command === undefined
            ? 'The rerun command cannot be shown exactly.'
            : prefix + '`' + command + '`' + suffix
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
    const description = (protect: Protect) => describeStepRun(last, protect)

    if (last.stage === 'archive' || last.stage === 'script') {
        return [description, ...failedOutputLines(last.outcome).map((line) => labelLines(line, last.step))]
    }

    if (last.stage === 'review') {
        return [
            (protect: Protect) =>
                [
                    description(protect),
                    ...reviewResultLines(last.outcome, protect).map((line) => labelLines(line, protect(last.step))),
                ].join('\n'),
        ]
    }

    if (last.stage === 'verify') {
        return [
            (protect: Protect) =>
                [
                    description(protect),
                    ...verifyResultLines(last.outcome, last.plan, protect).map((line) =>
                        labelLines(line, protect(last.step)),
                    ),
                ].join('\n'),
        ]
    }

    if (last.stage !== 'spec') {
        return [description]
    }

    const { outcome } = last

    switch (outcome._tag) {
        case 'questions': {
            return [
                description,
                ...planningLines(outcome.planning, last.step),
                ...questionLines(outcome.questions, last.step),
                rerunHint('answer: write the answers to a file and run ', answerArgs),
            ]
        }

        case 'check-failed': {
            return [description, ...problemLines(outcome.problems).map((line) => labelLines(line, last.step))]
        }

        case 'review-failed': {
            return [description, ...findingLines(outcome).map((line) => labelLines(line, last.step))]
        }

        default: {
            return [description]
        }
    }
}

export const makeCli = (stations: Stations, write = defaultWriter, argv = process.argv.slice(2)) => {
    const args = ['loopfab', ...argv]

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
            runWithOutput(flags.json, 'spec', write, (key) =>
                Effect.gen(function* () {
                    const request = agentRequest(flags, key)
                    const answers = yield* readAnswers(flags.answers).pipe(
                        Effect.catchTag('Refused', (refused) => endRefused(refused)),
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
                        (finalReview) =>
                            withAnswersPlaceholder(finalReview && !flags.review ? insertFlags(args, '--review') : args),
                    ).pipe(Effect.catchTag('Refused', (refused) => endRefused(refused)))
                    const { result } = ran
                    const specArgs = ran.finalReview && !flags.review ? insertFlags(args, '--review') : args

                    if (result._tag === 'failed') {
                        yield* output.error((protect) => failureDetails('spec', result.failure, protect).join('\n'))
                        yield* output.error(rerunHint('rerun ', specArgs, ' to continue'))

                        return yield* finish(ran.id, exitCode(result), result._tag, specArgs)
                    }

                    const { outcome } = result
                    yield* output.log((protect) => describeSpecOutcome(outcome, protect))

                    switch (outcome._tag) {
                        case 'questions': {
                            yield* printAll(output.log, [
                                ...planningLines(outcome.planning, 'spec'),
                                ...questionLines(outcome.questions, 'spec'),
                                rerunHint(
                                    'answer: write the answers to a file and run ',
                                    withAnswersPlaceholder(specArgs),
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
                            yield* output.log(rerunHint('paused: rerun ', specArgs, ' to continue'))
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

                    const resume = outcome._tag === 'quota' ? specArgs : undefined
                    const next = outcome._tag === 'questions' ? withAnswersPlaceholder(specArgs) : resume

                    return yield* finish(ran.id, exitCode(result), outcome._tag, next)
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
            feedback: Flag.String('feedback').pipe(
                Flag.withDescription('File with feedback to build on the published build'),
                Flag.optional,
            ),
        },
        (flags) =>
            runWithOutput(flags.json, 'build', write, (key) =>
                Effect.gen(function* () {
                    const feedback = yield* readFeedback(flags.feedback).pipe(
                        Effect.catchTag('Refused', (refused) => endRefused(refused)),
                    )
                    const ran = yield* runIssue(
                        {
                            ...agentRequest(flags, key),
                            check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                            maxRepairs: flags.maxRepairs,
                            feedback,
                        },
                        stations.build,
                    ).pipe(Effect.catchTag('Refused', (refused) => endRefused(refused)))

                    if (ran.result._tag === 'failed') {
                        const { failure } = ran.result
                        yield* output.error((protect) => failureDetails('build', failure, protect).join('\n'))
                        yield* output.error(rerun)
                    } else {
                        const { outcome } = ran.result
                        yield* output.log((protect) => summary(ran.result, protect))
                        yield* printAll(
                            (line: string) => output.log((protect) => protect(line)),
                            candidateLines(outcome.candidates, outcome._tag === 'published'),
                        )

                        if (ran.result.outcome._tag === 'quota') {
                            yield* output.log(paused)
                        }
                    }

                    return yield* finish(
                        ran.id,
                        exitCode(ran.result),
                        ran.result._tag === 'finished' ? ran.result.outcome._tag : ran.result._tag,
                        ran.result._tag === 'failed' || ran.result.outcome._tag === 'quota' ? args : undefined,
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
            acceptance: Flag.String('acceptance').pipe(
                Flag.withDescription('Shell command that runs the acceptance tests of verify steps'),
                Flag.optional,
            ),
            answers: Flag.String('answers').pipe(
                Flag.withDescription('File with answers to the pending questions'),
                Flag.optional,
            ),
        },
        (flags) =>
            runWithOutput(flags.json, 'run', write, (key) =>
                Effect.gen(function* () {
                    const request = agentRequest(flags, key)
                    const answers = yield* readAnswers(flags.answers).pipe(
                        Effect.catchTag('Refused', (refused) => endRefused(refused)),
                    )
                    const answersHint = withAnswersPlaceholder(args)
                    const workflowRequest = {
                        ...request,
                        json: flags.json,
                        workflow: flags.workflow,
                        check: { command: flags.check, timeoutSeconds: flags.checkTimeout },
                        acceptance: flags.acceptance,
                        answers,
                    }
                    const ran = yield* runWorkflow(
                        workflowRequest,
                        {
                            build: stations.build,
                            spec: stations.spec,
                            archive: stations.archive,
                            script: stations.script,
                            review: stations.review,
                            verify: stations.verify,
                        },
                        redirectAsk(stations.ask, flags.json),
                        answersHint,
                    ).pipe(
                        Effect.catchTags({
                            Refused: (refused) => endRefused(refused),
                            WorkflowSaveFailure: ({ workItem, failure }) =>
                                output
                                    .error((protect) => failureDetails('workflow', failure, protect).join('\n'))
                                    .pipe(
                                        Effect.andThen(output.error(rerun)),
                                        Effect.andThen(
                                            Effect.fail(new RunEnded({ code: 1, workItem, rerunArgs: args })),
                                        ),
                                    ),
                        }),
                    )
                    const { result } = ran

                    switch (result._tag) {
                        case 'failed': {
                            yield* output.error((protect) =>
                                failureDetails('step ' + protect(result.step), result.failure, protect).join('\n'),
                            )
                            yield* output.error(rerun)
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

                    const requiresAnswers =
                        result._tag === 'awaiting-approval' ||
                        (result._tag === 'paused' && result.last.outcome._tag === 'questions')
                    const resume = result._tag === 'paused' || result._tag === 'failed' ? args : undefined

                    return yield* finish(
                        ran.id,
                        workflowExitCode(result),
                        result._tag === 'ended' ? result.end : result._tag,
                        requiresAnswers ? answersHint : resume,
                    )
                }),
            ),
    ).pipe(Command.withDescription('Run or continue a workflow for an issue file'))

    const status = Command.make(
        'status',
        {
            id: Argument.String('id').pipe(Argument.withDescription('Run ID'), Argument.optional),
            stage: Flag.String('stage').pipe(Flag.withDescription('Filter runs by stage'), Flag.optional),
        },
        Effect.fn(function* ({ id, stage }) {
            if (Option.isSome(stage) && !['spec', 'build', 'review', 'verify', 'workflow'].includes(stage.value)) {
                return yield* writeDiagnostic(
                    write,
                    'refused: stage must be one of spec, build, review, verify, workflow',
                ).pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))))
            }

            const lines = yield* showStatus(process.cwd(), id, stage).pipe(
                Effect.catchTags({
                    Refused: (refused) =>
                        writeDiagnostic(write, `refused: ${refused.reason}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                        ),
                    UnknownRun: (unknown) =>
                        writeDiagnostic(write, `no run recorded for ${unknown.id}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                    MissingStageRun: (missing) =>
                        writeDiagnostic(write, `no ${missing.stage} run recorded for ${missing.id}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )

            yield* printAll((line: string) => write('stdout', line + '\n'), lines)
        }),
    ).pipe(Command.withDescription('Show recorded runs of every stage'))

    const stats = Command.make(
        'stats',
        {
            id: Argument.String('id').pipe(Argument.withDescription('Work item ID'), Argument.optional),
            json: Flag.Boolean('json').pipe(
                Flag.withDescription('Print the stored entries as JSON Lines'),
                Flag.withDefault(false),
            ),
        },
        Effect.fn(function* ({ id, json }) {
            if (json && Option.isNone(id)) {
                return yield* writeDiagnostic(write, 'refused: --json needs a work item ID').pipe(
                    Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                )
            }

            const { lines, warnings } = yield* showStats(process.cwd(), id, json).pipe(
                Effect.catchTags({
                    Refused: (refused) =>
                        writeDiagnostic(write, `refused: ${refused.reason}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                        ),
                    NoTelemetry: (missing) =>
                        writeDiagnostic(write, `no telemetry recorded for ${missing.id}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )

            yield* printAll((line: string) => write('stderr', line + '\n'), warnings)
            yield* printAll((line: string) => write('stdout', line + '\n'), lines)
        }),
    ).pipe(Command.withDescription('Show recorded turns, tokens and time per work item'))

    const transcript = Command.make(
        'transcript',
        {
            id: Argument.String('id').pipe(Argument.withDescription('Work item ID')),
            number: Argument.Int('number').pipe(
                Argument.withDescription('Number of the turn to print; without it, list the turns'),
                Argument.optional,
            ),
            json: Flag.Boolean('json').pipe(
                Flag.withDescription('Print the stored transcript as JSON Lines'),
                Flag.withDefault(false),
            ),
        },
        Effect.fn(function* ({ id, number, json }) {
            const lines = yield* showTranscripts(process.cwd(), id, number, json).pipe(
                Effect.catchTags({
                    Refused: (refused) =>
                        writeDiagnostic(write, `refused: ${refused.reason}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                        ),
                    NoTranscript: (missing) =>
                        writeDiagnostic(write, missing.reason).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )

            yield* printAll((line: string) => write('stdout', line + '\n'), yield* shieldLines(lines))
        }),
    ).pipe(Command.withDescription('Show what the agent was asked, said and ran in each turn of a work item'))

    const printWorkflows = <R>(lines: Effect.Effect<readonly string[], Refused, R>) =>
        lines.pipe(
            Effect.catchTag('Refused', (refused) =>
                writeDiagnostic(write, `refused: ${refused.reason}`).pipe(
                    Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                ),
            ),
            Effect.flatMap((shown) => printAll((line: string) => write('stdout', line + '\n'), shown)),
        )
    const warn = (line: string) => write('stderr', line + '\n')

    const workflow = Command.make('workflow').pipe(
        Command.withDescription('Check and show the workflows of the worktree config'),
        Command.withSubcommands([
            Command.make('check', {}, () => printWorkflows(checkWorkflows(process.cwd(), warn))).pipe(
                Command.withDescription('Check .loopfab/config.yaml before it is committed'),
            ),
            Command.make(
                'show',
                {
                    name: Argument.String('name').pipe(Argument.withDescription('Workflow name'), Argument.optional),
                    mermaid: Flag.Boolean('mermaid').pipe(
                        Flag.withDescription('Print the workflow as a Mermaid flowchart'),
                        Flag.withDefault(false),
                    ),
                    theme: Flag.Literals('theme', DIAGRAM_THEMES).pipe(
                        Flag.withDescription(
                            'Colours of the --mermaid diagram: auto leaves arrows and background to the page, dark needs a dark page (default auto)',
                        ),
                        Flag.optional,
                    ),
                },
                ({ name, mermaid, theme }) => {
                    if (!mermaid && Option.isSome(theme)) {
                        return printWorkflows(Effect.fail(new Refused({ reason: '--theme needs --mermaid' })))
                    }

                    return printWorkflows(
                        Option.match(name, {
                            onNone: () =>
                                mermaid
                                    ? Effect.fail(new Refused({ reason: '--mermaid needs a workflow name' }))
                                    : listWorkflows(process.cwd(), warn),
                            onSome: (selected) =>
                                showWorkflow(
                                    process.cwd(),
                                    warn,
                                    selected,
                                    mermaid ? Option.getOrElse(theme, () => 'auto' as const) : undefined,
                                ),
                        }),
                    )
                },
            ).pipe(Command.withDescription('List the workflows or show one with its inherited steps')),
        ]),
    )

    const evidence = Command.make(
        'evidence',
        { id: Argument.String('id').pipe(Argument.withDescription('Work item ID of a workflow run')) },
        Effect.fn(function* ({ id }) {
            const lines = yield* showEvidence(process.cwd(), id).pipe(
                Effect.catchTags({
                    Refused: (refused) =>
                        writeDiagnostic(write, `refused: ${refused.reason}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 2 }))),
                        ),
                    UnknownRun: (unknown) =>
                        writeDiagnostic(write, `no workflow run recorded for ${unknown.id}`).pipe(
                            Effect.andThen(Effect.fail(new RunEnded({ code: 1 }))),
                        ),
                }),
            )

            yield* printAll((line: string) => write('stdout', line + '\n'), lines)
        }),
    ).pipe(Command.withDescription('Print the evidence packet of a workflow run'))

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
            effort: Flag.Literals('effort', EFFORT_MODES).pipe(
                Flag.withDescription(`Review effort: auto picks it from the change (default ${DEFAULTS.reviewEffort})`),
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
            runWithOutput(flags.json, 'review', write, (key) =>
                Effect.gen(function* () {
                    if (flags.preview) {
                        const { lines, plan } = yield* reviewPreview(process.cwd(), flags.id, flags.effort).pipe(
                            Effect.catchTag('Refused', (refused) => endRefused(refused, flags.id)),
                        )

                        yield* output.log((protect) => lines(protect).join('\n'))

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
                            effort: flags.effort,
                        },
                        stations.review,
                    ).pipe(
                        Effect.catchTags({
                            Refused: (refused) => endRefused(refused, flags.id),
                            StageFailure: (failure) =>
                                output
                                    .error((protect) => failureDetails('review', failure, protect).join('\n'))
                                    .pipe(
                                        Effect.andThen(output.error(rerun)),
                                        Effect.andThen(
                                            Effect.fail(new RunEnded({ code: 1, workItem: flags.id, rerunArgs: args })),
                                        ),
                                    ),
                        }),
                    )

                    yield* output.log((protect) => reviewOutputLines(result.id, result.outcome, protect).join('\n'))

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

    const verify = Command.make(
        'verify',
        {
            ...hostFlags,
            id: Argument.String('id').pipe(Argument.withDescription('Work item ID of a published build')),
            acceptance: Flag.String('acceptance').pipe(
                Flag.withDescription('Shell command that runs the acceptance tests and writes JUnit to $LOOPFAB_JUNIT'),
                Flag.optional,
            ),
            acceptanceTimeout: seconds(
                'acceptance-timeout',
                'Acceptance test timeout in seconds',
                DEFAULTS.acceptanceTimeoutSeconds,
            ),
            maxRepairs: count(
                'max-repairs',
                'Repair turns allowed for missing or weak tests',
                DEFAULTS.verifyMaxRepairs,
            ),
        },
        (flags) =>
            runWithOutput(flags.json, 'verify', write, (key) =>
                Effect.gen(function* () {
                    const result = yield* verifyWork(
                        {
                            cwd: process.cwd(),
                            id: flags.id,
                            baseUrl: flags.baseUrl,
                            key,
                            model: flags.model,
                            agentImage: flags.agentImage,
                            checkImage: flags.checkImage,
                            agentTimeoutSeconds: flags.agentTimeout,
                            dns: flags.dns,
                            dnsAllowPrivate: flags.dnsAllowPrivate,
                            acceptance: { command: flags.acceptance, timeoutSeconds: flags.acceptanceTimeout },
                            maxRepairs: flags.maxRepairs,
                        },
                        stations.verify,
                    ).pipe(
                        Effect.catchTags({
                            Refused: (refused) => endRefused(refused, flags.id),
                            StageFailure: (failure) =>
                                output
                                    .error((protect) => failureDetails('verify', failure, protect).join('\n'))
                                    .pipe(
                                        Effect.andThen(output.error(rerun)),
                                        Effect.andThen(
                                            Effect.fail(new RunEnded({ code: 1, workItem: flags.id, rerunArgs: args })),
                                        ),
                                    ),
                        }),
                    )

                    yield* output.log((protect) => verifyOutputLines(result, protect).join('\n'))

                    if (result.outcome._tag === 'quota') {
                        yield* output.log(paused)
                    }

                    return yield* finish(
                        result.id,
                        verifyExitCode(result.outcome),
                        result.outcome._tag,
                        result.outcome._tag === 'quota' ? args : undefined,
                    )
                }),
            ),
    ).pipe(Command.withDescription('Verify a published build with acceptance tests written from its spec scenarios'))

    const score = Command.make(
        'score',
        {
            json: jsonFlag,
            id: Argument.String('id').pipe(Argument.withDescription('Work item ID of a run with a published build')),
            scorer: Flag.String('scorer').pipe(
                Flag.withDescription('Run only this scorer; may be repeated (default all)'),
                Flag.atLeast(0),
            ),
            issue: Flag.String('issue').pipe(
                Flag.withDescription('Markdown issue file, for a run without a spec change or transcripts'),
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
            runWithOutput(flags.json, 'score', write, (key) =>
                Effect.gen(function* () {
                    const results = yield* scoreWork(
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
                            scorers: flags.scorer,
                            issue: flags.issue,
                        },
                        stations.score,
                        (result) => output.log((protect) => scoreLines(result, protect)),
                    ).pipe(Effect.catchTag('Refused', (refused) => endRefused(refused, flags.id)))
                    yield* output.log(`show: loopfab stats ${flags.id}`)

                    return { workItem: flags.id, ...scoreOutcome(results) }
                }),
            ),
    ).pipe(Command.withDescription('Judge a published build with the scorers of the repository'))

    const bench = Command.make(
        'bench',
        {
            suite: Argument.String('suite').pipe(
                Argument.withDescription('Name of a folder in .loopfab/benchmarks/ at HEAD'),
            ),
            plan: Flag.Boolean('plan').pipe(
                Flag.withDescription('Print the stored and missing trials without running any'),
                Flag.withDefault(false),
            ),
            report: Flag.Boolean('report').pipe(
                Flag.withDescription('Print the comparison of the stored trials without running any'),
                Flag.withDefault(false),
            ),
            json: Flag.Boolean('json').pipe(
                Flag.withDescription('With --report, print every stored result as JSON Lines'),
                Flag.withDefault(false),
            ),
            maxTokens: Flag.Int('max-tokens').pipe(
                Flag.withSchema(Seconds),
                Flag.withDescription('Input and output tokens this command may use (default maxTokens of the suite)'),
                Flag.optional,
            ),
            baseUrl: agentFlags.baseUrl,
            dns: agentFlags.dns,
            dnsAllowPrivate: agentFlags.dnsAllowPrivate,
        },
        ({ suite, plan, report, json, maxTokens, baseUrl, dns, dnsAllowPrivate }) => {
            if (plan && report) {
                return printWorkflows(Effect.fail(new Refused({ reason: 'use either --plan or --report' })))
            }

            if (json && !report) {
                return printWorkflows(Effect.fail(new Refused({ reason: '--json needs --report' })))
            }

            if (plan || report) {
                return printWorkflows(
                    Effect.gen(function* () {
                        if (plan) {
                            yield* refuseOverrides
                        }

                        const benchmark = yield* loadBenchmark(process.cwd(), suite)
                        const { lines, results } = yield* readResults(benchmark)

                        if (plan) {
                            return planLines(
                                benchmark,
                                results,
                                Option.getOrElse(maxTokens, () => benchmark.maxTokens),
                            )
                        }

                        return json ? lines : comparisonLines(benchmark, results)
                    }),
                )
            }

            return runWithOutput(false, 'bench', write, (key) =>
                runBench({ cwd: process.cwd(), suite, maxTokens, baseUrl, dns, dnsAllowPrivate, key }, stations).pipe(
                    Effect.catchTags({
                        Refused: (refused) => endRefused(refused),
                        TrialFailure: ({ reason }) =>
                            output
                                .error(`failed: ${reason}`)
                                .pipe(Effect.andThen(Effect.fail(new RunEnded({ code: 1 })))),
                    }),
                ),
            )
        },
    ).pipe(Command.withDescription('Compare configurations on the tasks of a benchmark suite'))

    return Command.make('loopfab').pipe(
        Command.withSubcommands([
            run,
            spec,
            build,
            review,
            verify,
            score,
            bench,
            workflow,
            status,
            stats,
            transcript,
            evidence,
        ]),
    )
}
