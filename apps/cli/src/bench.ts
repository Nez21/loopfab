import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { EventReporter, withEventSource } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import type { ScriptOutcome } from '@loopfab/script'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Cause, Clock, Config, Deferred, Effect, Exit, Option, Result } from 'effect'

import type { Ask } from './ask.ts'
import {
    RAISE_LIMIT,
    appendResult,
    comparisonLines,
    formatCount,
    missingTrials,
    readResults,
    refusedByLimit,
} from './benchmark-results.ts'
import type { PlannedTrial, StepUsage, Tally, TrialResult, UnfinishedTrial } from './benchmark-results.ts'
import { loadBenchmark, trialScoreRequest, trialWorkflowRequest } from './benchmarks.ts'
import type { Benchmark, BenchmarkTask } from './benchmarks.ts'
import { Refused } from './errors.ts'
import { output, runWithOutput } from './output.ts'
import { authorOf, checkHost, checkSandbox } from './preflight.ts'
import type { HostRequest } from './request.ts'
import { scoreWork } from './score.ts'
import type { Score, ScorerResult } from './score.ts'
import { checkSettings } from './settings.ts'
import { formatDuration } from './stats.ts'
import {
    TrialFailure,
    createCheckCommit,
    createTrialRepository,
    keepTrial,
    restoreLoopfabFolder,
    temporaryFolder,
} from './trial-repository.ts'
import { WORKFLOW_NAMESPACE, loadWorkflowRun, runWorkflow } from './workflow-run.ts'
import type { Script, WorkflowResult, WorkflowStations } from './workflow-run.ts'

export interface BenchRequest extends HostRequest {
    readonly cwd: string
    readonly suite: string
    readonly maxTokens: Option.Option<number>
}

interface BenchStations extends WorkflowStations {
    readonly score: Score
}

type MutableTally = { -readonly [Key in keyof Tally]: Tally[Key] }

interface OpenTrial {
    readonly id: string
    readonly directory: string
    readonly issue: string
    readonly startedAt: number
    readonly usage: MutableTally
    readonly judging: MutableTally
    readonly steps: StepUsage[]
    isStored: boolean
}

type TrialEnd = { readonly _tag: 'finished'; readonly result: TrialResult } | { readonly _tag: 'quota' | 'limited' }

const OVERRIDES = ['LOOPFAB_MODEL', 'LOOPFAB_AGENT_IMAGE']

export const refuseOverrides = Effect.forEach(
    OVERRIDES,
    (name) =>
        Effect.flatMap(Effect.orDie(Config.option(Config.String(name))), (value) =>
            Option.isSome(value)
                ? Effect.fail(new Refused({ reason: `unset ${name}: it would override every configuration` }))
                : Effect.void,
        ),
    { discard: true },
)

const emptyTally = (): MutableTally => ({ turns: 0, input: 0, cachedInput: 0, output: 0 })

const describeUsage = ({ turns, usage }: Pick<StepUsage, 'turns' | 'usage'>) =>
    usage === undefined && turns > 0
        ? 'tokens ?'
        : `${formatCount((usage?.input ?? 0) + (usage?.output ?? 0))} tokens (${formatCount(usage?.cachedInput ?? 0)} cached)`

const makeMeter = Effect.fnUntraced(function* (maxTokens: number) {
    const blocked = yield* Deferred.make<void>()
    let spent = 0
    let isUnmetered = false
    let isBlocked = false

    const hasReachedLimit = () => spent >= maxTokens

    const stopReason = () => {
        if (isUnmetered) {
            return 'a turn reported no token usage, so the token limit cannot be kept'
        }

        return hasReachedLimit()
            ? `the token limit is reached: ${formatCount(spent)} of ${formatCount(maxTokens)}`
            : undefined
    }

    const count = (
        tally: MutableTally,
        step: { tally: MutableTally; hasUsage: boolean } | undefined,
        event: Extract<RunEvent, { readonly type: 'turn.ended' }>,
    ) => {
        const { outcome, usage } = event.data
        const tallies = step === undefined ? [tally] : [tally, step.tally]

        for (const each of tallies) {
            each.turns += 1
        }

        if (usage === undefined) {
            isUnmetered ||= outcome === 'succeeded' || outcome === 'timeout'

            return
        }

        for (const each of tallies) {
            each.input += usage.input
            each.cachedInput += usage.cachedInput
            each.output += usage.output
        }

        if (step !== undefined) {
            step.hasUsage = true
        }

        spent += usage.input + usage.output
    }

    const metered = <A, E, R>(
        operation: Effect.Effect<A, E, R>,
        tally: MutableTally,
        steps: StepUsage[],
        progress: (line: string) => Effect.Effect<void>,
    ) => {
        const open = new Map<string, { tally: MutableTally; hasUsage: boolean }>()

        const close = (
            step: string,
            stage: string,
            data: { readonly outcome: string; readonly durationMs: number },
        ) => {
            const { tally: used, hasUsage } = open.get(step) ?? { tally: emptyTally(), hasUsage: false }
            const { turns, input, cachedInput, output: written } = used
            const closed: StepUsage = {
                stage,
                step,
                outcome: data.outcome,
                durationMs: data.durationMs,
                turns,
                ...((turns === 0 || hasUsage) && { usage: { input, cachedInput, output: written } }),
            }
            open.delete(step)
            steps.push(closed)

            return `  ${step}: ${closed.outcome}, ${formatDuration(closed.durationMs)}, ${describeUsage(closed)}, ${formatCount(spent)} of ${formatCount(maxTokens)}`
        }

        return Effect.flatMap(EventReporter, (report) =>
            operation.pipe(
                Effect.provideService(EventReporter, (source: EventSource, event: RunEvent) =>
                    Effect.suspend(() => {
                        const stage = source.stage ?? 'workflow'
                        const step = source.step ?? stage

                        if (event.type === 'stage.started') {
                            open.set(step, { tally: emptyTally(), hasUsage: false })
                        }

                        if (event.type === 'turn.started' && stopReason() !== undefined) {
                            isBlocked = true

                            return Effect.andThen(Deferred.done(blocked, Exit.void), Effect.never)
                        }

                        if (event.type === 'turn.ended') {
                            count(tally, open.get(step), event)
                        }

                        return event.type === 'stage.ended'
                            ? Effect.andThen(report(source, event), progress(close(step, stage, event.data)))
                            : report(source, event)
                    }),
                ),
            ),
        )
    }

    return {
        spent: () => spent,
        hasReachedLimit,
        stopReason,
        metered,
        isBlocked: () => isBlocked,
        blocked: Deferred.await(blocked),
    }
})
type Meter = Effect.Success<ReturnType<typeof makeMeter>>

const describeStageFailure = (failure: {
    readonly phase: string
    readonly operation: string
    readonly detail?: string | undefined
}) =>
    new TrialFailure({
        reason: `failed during ${failure.phase} (${failure.operation})${failure.detail === undefined ? '' : `: ${failure.detail}`}`,
    })

const describeCheck = (command: string, outcome: ScriptOutcome) => {
    if (outcome._tag === 'passed') {
        return 'solved'
    }

    if (outcome.command !== command) {
        return 'the dependencies of the check could not be installed'
    }

    return outcome.check._tag === 'exited'
        ? `the check failed with exit code ${outcome.check.exitCode}`
        : 'the check timed out'
}

const runCheck = Effect.fnUntraced(function* (
    benchmark: Benchmark,
    script: Script,
    task: BenchmarkTask,
    build: { readonly repository: string; readonly commit: string },
    hasFiles: boolean,
) {
    const { repository, config } = benchmark
    const { command, files } = task.check
    const directory = join(yield* temporaryFolder, 'repository')
    const commit = yield* createCheckCommit(
        directory,
        build,
        files === undefined || !hasFiles ? undefined : { ...files, repository },
    )
    const settings = yield* checkSettings(command, config).pipe(
        Effect.mapError(({ reason }) => new TrialFailure({ reason })),
    )

    return yield* withEventSource(script({ ...settings, repository: directory, commit }), {
        stage: 'check',
        step: task.name,
    }).pipe(Effect.catchTag('StageFailure', (failure) => Effect.fail(describeStageFailure(failure))))
}, Effect.scoped)

const proveCheck = Effect.fnUntraced(function* (benchmark: Benchmark, script: Script, task: BenchmarkTask) {
    const { repository } = benchmark
    const { command, files } = task.check
    const before = yield* runCheck(benchmark, script, task, { repository, commit: task.base }, true)
    const isTelling = before._tag === 'failed' && before.command === command && before.check._tag === 'exited'

    if (!isTelling) {
        const found = before._tag === 'passed' ? 'the check already passes' : describeCheck(command, before)

        return yield* new Refused({
            reason: `${task.path}: at the base, before any work, ${found}; it must run and fail there`,
        })
    }

    if (files === undefined) {
        return
    }

    const after = yield* runCheck(benchmark, script, task, { repository, commit: files.from }, false)

    if (after._tag === 'failed') {
        return yield* new Refused({
            reason: `${task.path}: at ${files.from}, which should solve the task, ${describeCheck(command, after)}`,
        })
    }
})

const invoke = <A, E, R>(
    command: string,
    run: (key: HostRequest['key']) => Effect.Effect<A, E, R>,
    warn: (text: string) => Effect.Effect<void>,
) =>
    Effect.gen(function* () {
        let settled = Option.none<Result.Result<A, E>>()
        yield* runWithOutput(
            false,
            command,
            (channel, text) => (channel === 'stderr' ? warn(text.trimEnd()) : Effect.void),
            (key) =>
                Effect.map(Effect.result(run(key)), (result) => {
                    settled = Option.some(result)

                    return { exitCode: 0, outcome: result._tag }
                }),
        ).pipe(Effect.orDie)

        return yield* Effect.fromResult(Option.getOrThrow(settled))
    })

const pausedOutcome = (result: Exclude<WorkflowResult, { readonly _tag: 'ended' | 'failed' }>) =>
    result._tag === 'awaiting-approval'
        ? `${result.step}: waits for approval`
        : `${result.last.step}: ${result.last.outcome._tag}`

const agentFailure = (result: WorkflowResult) => {
    if (result._tag !== 'ended' || Option.isNone(result.last)) {
        return
    }

    const { step, outcome } = result.last.value

    return outcome._tag === 'agent-error' && outcome.reason !== 'timeout'
        ? new TrialFailure({ reason: `${step}: the agent failed (${outcome.reason})` })
        : undefined
}

const lastBuild = Effect.fnUntraced(function* (repository: string, id: string) {
    const found = yield* loadWorkflowRun(id).pipe(
        Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
        Effect.mapError(
            ({ operation, detail }) =>
                new TrialFailure({ reason: `cannot read the workflow record: ${detail ?? operation}` }),
        ),
    )

    if (Option.isNone(found)) {
        return yield* new TrialFailure({ reason: 'the workflow left no record' })
    }

    const { steps, end = 'stop' } = found.value.record
    const builds = steps.filter(({ stage }) => stage === 'build')

    return {
        commit: builds.findLast((step) => step.commit !== undefined)?.commit,
        outcome: `${builds.at(-1)?.step ?? 'workflow'}: ${builds.at(-1)?.outcome ?? end}`,
    }
})

const scoresOf = (results: readonly ScorerResult[]) => ({
    scores: results
        .filter((result) => result._tag === 'scored')
        .map(({ entry: { scorer, label, score, passingScore, reason } }) => ({
            scorer,
            label,
            score,
            passingScore,
            reason,
        })),
    notScored: results
        .filter((result) => result._tag === 'not-scored')
        .map(({ scorer, reason }) => ({ scorer, reason })),
})

const describeTrialError = (error: Refused | TrialFailure | { readonly _tag: string }) =>
    error instanceof Refused || error instanceof TrialFailure ? error.reason : 'the workflow record could not be saved'

const unfinishedReason = <E extends Parameters<typeof describeTrialError>[0]>(
    exit: Exit.Exit<TrialEnd, E>,
    meter: Meter,
): Pick<UnfinishedTrial, 'unfinished' | 'reason'> | undefined => {
    if (Exit.isSuccess(exit)) {
        return exit.value._tag === 'quota' ? { unfinished: 'quota', reason: 'quota reached' } : undefined
    }

    const error = Cause.findErrorOption(exit.cause)

    if (Option.isSome(error)) {
        return { unfinished: 'failure', reason: describeTrialError(error.value) }
    }

    return meter.isBlocked()
        ? {
              unfinished: meter.hasReachedLimit() ? 'limit' : 'failure',
              reason: meter.stopReason() ?? 'the token limit is reached',
          }
        : undefined
}

const runTrial = Effect.fnUntraced(function* (
    benchmark: Benchmark,
    request: BenchRequest,
    stations: BenchStations,
    meter: Meter,
    { task, variant }: PlannedTrial,
    trial: OpenTrial,
) {
    const { id, directory, issue, usage, judging, steps, startedAt } = trial
    const context = yield* Effect.context<never>()
    const progress = (line: string) => output.log(line).pipe(Effect.provideContext(context))
    const warn = (line: string) => output.error(line).pipe(Effect.provideContext(context))
    const host = { baseUrl: request.baseUrl, dns: request.dns, dnsAllowPrivate: request.dnsAllowPrivate }
    const { result } = yield* invoke(
        'run',
        (key) =>
            meter.metered(
                runWorkflow(
                    { ...trialWorkflowRequest(directory, benchmark.workflow, issue), ...host, key },
                    stations,
                    Option.none<Ask<never>>(),
                ),
                usage,
                steps,
                progress,
            ),
        warn,
    )
    const durationMs = Math.max(0, Math.round((yield* Clock.currentTimeMillis) - startedAt))

    if (result._tag === 'failed') {
        return yield* describeStageFailure(result.failure)
    }

    if (result._tag === 'paused' && result.last.outcome._tag === 'quota') {
        return { _tag: 'quota' } satisfies TrialEnd
    }

    const failure = agentFailure(result)

    if (failure !== undefined) {
        return yield* failure
    }

    const build = yield* lastBuild(directory, id)
    const finish = Effect.fnUntraced(function* (
        ended: Pick<TrialResult, 'solved' | 'outcome' | 'scores' | 'notScored'>,
    ) {
        const finished: TrialResult = {
            trial: id,
            finishedAt: new Date(yield* Clock.currentTimeMillis).toISOString(),
            task: task.name,
            configuration: variant.name,
            version: benchmark.versionOf(task, variant),
            ...(build.commit !== undefined && { commit: build.commit }),
            ...ended,
            durationMs,
            steps,
            usage,
            judging,
        }
        yield* keepTrial(benchmark.repository, { id, directory, commit: build.commit }).pipe(
            Effect.andThen(
                appendResult(benchmark, finished).pipe(
                    Effect.mapError(
                        (error) =>
                            new TrialFailure({
                                reason: `cannot store the result: ${error.detail ?? error.operation}`,
                            }),
                    ),
                ),
            ),
            Effect.andThen(
                Effect.sync(() => {
                    trial.isStored = true
                }),
            ),
            Effect.uninterruptible,
        )

        return { _tag: 'finished', result: finished } satisfies TrialEnd
    })

    if (result._tag !== 'ended') {
        return yield* finish({ solved: false, outcome: pausedOutcome(result), scores: [], notScored: [] })
    }

    if (build.commit === undefined) {
        return yield* finish({ solved: false, outcome: build.outcome, scores: [], notScored: [] })
    }

    const checked = yield* runCheck(
        benchmark,
        stations.script,
        task,
        { repository: directory, commit: build.commit },
        true,
    )
    yield* restoreLoopfabFolder(directory, benchmark.plainFiles)
    const scored =
        benchmark.scorers.length === 0
            ? []
            : yield* invoke(
                  'score',
                  (key) =>
                      meter.metered(
                          scoreWork(
                              { ...trialScoreRequest(directory, id, issue, benchmark.scorers), ...host, key },
                              stations.score,
                              () => Effect.void,
                          ),
                          judging,
                          steps,
                          progress,
                      ),
                  warn,
              )

    if (scored.some(({ _tag }) => _tag === 'quota')) {
        return { _tag: 'quota' } satisfies TrialEnd
    }

    return yield* finish({
        solved: checked._tag === 'passed',
        outcome: describeCheck(task.check.command, checked),
        ...scoresOf(scored),
    })
})

const keepUnfinished = Effect.fnUntraced(function* (
    benchmark: Benchmark,
    { task, variant }: PlannedTrial,
    trial: OpenTrial,
    ended: Pick<UnfinishedTrial, 'unfinished' | 'reason'>,
) {
    const { id, directory, startedAt, steps, usage, judging } = trial
    const commit = Option.getOrUndefined(yield* Effect.option(lastBuild(directory, id)))?.commit
    const now = yield* Clock.currentTimeMillis
    yield* keepTrial(benchmark.repository, { id, directory, commit }).pipe(
        Effect.andThen(
            appendResult(benchmark, {
                trial: id,
                finishedAt: new Date(now).toISOString(),
                task: task.name,
                configuration: variant.name,
                version: benchmark.versionOf(task, variant),
                ...(commit !== undefined && { commit }),
                ...ended,
                durationMs: Math.max(0, Math.round(now - startedAt)),
                steps,
                usage,
                judging,
            }),
        ),
        Effect.andThen(output.log(`  kept as unfinished: ${id}`)),
        Effect.catch((error) =>
            output.error(
                `warning: cannot keep the unfinished ${id}: ${error instanceof TrialFailure ? error.reason : (error.detail ?? error.operation)}`,
            ),
        ),
    )
})

const attempt = Effect.fnUntraced(function* (
    benchmark: Benchmark,
    request: BenchRequest,
    stations: BenchStations,
    meter: Meter,
    author: { readonly name: string; readonly email: string },
    planned: PlannedTrial,
) {
    const id = `trial-${randomBytes(4).toString('hex')}`
    const folder = yield* temporaryFolder
    const directory = join(folder, 'repository')
    const issue = join(folder, `${id}.md`)
    yield* createTrialRepository(directory, {
        repository: benchmark.repository,
        base: planned.task.base,
        files: planned.variant.files,
        author,
    })
    yield* Effect.tryPromise({
        try: () => writeFile(issue, `---\nid: ${id}\n---\n${planned.task.issue}`),
        catch: () => new TrialFailure({ reason: 'cannot write the issue of a trial' }),
    })
    const trial: OpenTrial = {
        id,
        directory,
        issue,
        startedAt: yield* Clock.currentTimeMillis,
        usage: emptyTally(),
        judging: emptyTally(),
        steps: [],
        isStored: false,
    }

    return yield* runTrial(benchmark, request, stations, meter, planned, trial).pipe(
        Effect.onExit((exit) => {
            const ended = unfinishedReason(exit, meter)

            return ended === undefined || trial.isStored || trial.usage.turns + trial.judging.turns === 0
                ? Effect.void
                : keepUnfinished(benchmark, planned, trial, ended)
        }),
    )
}, Effect.scoped)

export const runBench = Effect.fn('cli.bench')(function* (request: BenchRequest, stations: BenchStations) {
    yield* refuseOverrides
    const benchmark = yield* loadBenchmark(request.cwd, request.suite)
    yield* checkHost(request)
    const author = yield* authorOf(benchmark.repository)
    const earlier = yield* readResults(benchmark)
    const queue = missingTrials(benchmark, earlier.results)
    const maxTokens = Option.getOrElse(request.maxTokens, () => benchmark.maxTokens)
    const meter = yield* makeMeter(maxTokens)
    const [first] = queue
    const refusal = first === undefined ? undefined : refusedByLimit(benchmark, earlier.unfinished, first, maxTokens)

    if (refusal !== undefined) {
        return yield* new Refused({
            reason: `${refusal}, so a limit of ${formatCount(maxTokens)} is too low: ${RAISE_LIMIT}`,
        })
    }

    if (queue.length > 0) {
        yield* checkSandbox
    }

    const pending = new Set(queue.map((trial) => trial.task))

    for (const task of pending) {
        yield* output.log(`check of ${task.name}: before any work it must fail`)
        yield* proveCheck(benchmark, stations.script, task)
    }

    let failures = 0
    let hasQuota = false
    let isTooLarge = false
    let tooLarge: string | undefined

    for (const [index, trial] of queue.entries()) {
        if (hasQuota || meter.stopReason() !== undefined) {
            break
        }

        const { task, variant, number } = trial
        const spentBefore = meter.spent()
        tooLarge = refusedByLimit(benchmark, earlier.unfinished, trial, maxTokens - spentBefore)

        if (tooLarge !== undefined) {
            isTooLarge = refusedByLimit(benchmark, earlier.unfinished, trial, maxTokens) !== undefined
            break
        }

        yield* output.log(`trial ${index + 1} of ${queue.length}: ${task.name}, ${variant.name}, number ${number}`)
        const ended = yield* attempt(benchmark, request, stations, meter, author, trial).pipe(
            Effect.raceFirst(Effect.as(meter.blocked, { _tag: 'limited' } satisfies TrialEnd)),
            Effect.catch((error) => Effect.succeed({ _tag: 'failed', reason: describeTrialError(error) } as const)),
        )

        if (ended._tag === 'failed') {
            failures += 1
            yield* output.error(`  failed: ${ended.reason}`)
        } else if (ended._tag === 'finished') {
            const { solved, outcome } = ended.result
            yield* output.log(
                `  ${solved ? 'solved' : `not solved: ${outcome}`} (${ended.result.trial}, ${formatCount(meter.spent())} tokens so far)`,
            )
        }

        hasQuota = ended._tag === 'quota'
        isTooLarge = ended._tag === 'limited' && meter.spent() - spentBefore >= maxTokens
    }

    const found = yield* readResults(benchmark)
    yield* Effect.forEach(comparisonLines(benchmark, found), (line) => output.log(line), { discard: true })

    if (hasQuota) {
        yield* output.log('stopped: quota reached; run the same command later to continue')

        return { exitCode: 3, outcome: 'quota' }
    }

    const reason =
        meter.stopReason() ??
        (tooLarge === undefined
            ? undefined
            : `${tooLarge}, more than the ${formatCount(maxTokens - meter.spent())} left`)
    const isComplete = missingTrials(benchmark, found.results).length === 0

    if (!isComplete && reason !== undefined) {
        yield* output.log(`stopped: ${reason}; ${isTooLarge ? RAISE_LIMIT : 'run the same command to continue'}`)

        return { exitCode: 3, outcome: 'limited' }
    }

    return failures === 0 ? { exitCode: 0, outcome: 'done' } : { exitCode: 1, outcome: 'failed' }
})
