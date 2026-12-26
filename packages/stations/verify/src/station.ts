import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

import {
    COMMIT_ID,
    captureCandidate,
    fetchArgs,
    fetchCandidate,
    fromSandbox,
    git,
    keepCheckpoint,
    makeCommit,
    openSession,
    publishTree,
    reportCheck,
    scratchDirectory,
    seedSource,
    stageFailure,
} from '@loopfab/attempt'
import type { CheckResult } from '@loopfab/attempt'
import { Spec } from '@loopfab/contracts'
import { Sandbox, SOURCE, WORK, cloneWorkspace } from '@loopfab/sandbox'
import { Effect, Option } from 'effect'

import { checkConformance, seriousCount } from './conformance.ts'
import { DECLARATION, parseDeclaration, PRESERVED } from './declaration.ts'
import { checkDisputes, readRulings, RULINGS } from './dispute.ts'
import type { Dispute, DisputeRecord } from './dispute.ts'
import { intakeCandidate } from './intake.ts'
import { candidateReference, loadVerify, makeVerifyJournal, restoreOutcome } from './journal.ts'
import type { VerifyProgress } from './journal.ts'
import type { AcceptanceFile, VerifyInput, VerifyOutcome } from './model.ts'
import { AcceptancePlanError, planAcceptance } from './plan.ts'
import type { AcceptancePlan } from './plan.ts'
import { rejectionPrompt, repairPrompt, rewritePrompt, rulingPrompt, writePrompt } from './prompt.ts'
import type { DisputeEvidence } from './prompt.ts'
import { earlierTests, overlayTree, retiredTests, runTests } from './run.ts'
import {
    failLostItems,
    judgeItem,
    NO_DECLARATIONS,
    requiresRepair,
    orphansOf,
    outcomeOf,
    regressionsOf,
} from './verdict.ts'
import type { Declarations, ItemVerdict, RunResults } from './verdict.ts'

const PLAN_TIMEOUT_MS = 120_000
const MAX_PLAN_OUTPUT_BYTES = 1024 * 1024

const validate = (input: VerifyInput) => {
    if (!COMMIT_ID.test(input.base) || !COMMIT_ID.test(input.head)) {
        return 'resolve-base'
    }

    const { command, paths, timeoutMs } = input.acceptance

    if (command.trim() === '' || paths.length === 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        return 'validate-acceptance'
    }

    return Number.isSafeInteger(input.maxRepairs) && input.maxRepairs >= 0 ? undefined : 'validate-repairs'
}

const hasPath = Effect.fnUntraced(function* (source: string, commit: string, path: string, isDirectory: boolean) {
    const output = yield* git(
        'input',
        source,
        'find-path',
        ['ls-tree', ...(isDirectory ? ['-d'] : []), '--full-tree', '--name-only', commit, '--', path],
        { env: { GIT_LITERAL_PATHSPECS: '1' } },
    )

    return output.toString('utf8').trim() !== ''
})

const readPlan = Effect.fnUntraced(function* (input: VerifyInput, source: string) {
    const spec = yield* Spec
    const scenarios = spec.scenarios(input.id)
    const check = yield* Effect.scoped(
        reportCheck(
            'verify-plan',
            Effect.gen(function* () {
                const sandbox = yield* Sandbox
                const vm = yield* sandbox
                    .create({
                        label: 'verify-plan',
                        image: input.agentVm.image,
                        ...(input.agentVm.allowUnpinned !== undefined && {
                            allowUnpinned: input.agentVm.allowUnpinned,
                        }),
                        mounts: [{ host: source, guest: SOURCE }],
                    })
                    .pipe(Effect.mapError(fromSandbox('check', 'create-vm')))
                yield* cloneWorkspace(vm, input.head).pipe(Effect.mapError(fromSandbox('check', 'clone-workspace')))

                return yield* vm
                    .exec({
                        cmd: 'sh',
                        args: ['-c', scenarios.command],
                        cwd: WORK,
                        timeoutMs: PLAN_TIMEOUT_MS,
                        maxOutputBytes: MAX_PLAN_OUTPUT_BYTES,
                    })
                    .pipe(
                        Effect.map((result): CheckResult => ({ _tag: 'exited', ...result })),
                        Effect.catchTags({
                            CommandTimeout: ({ timeoutMs, stdout, stderr }) =>
                                Effect.succeed<CheckResult>({ _tag: 'timed-out', timeoutMs, stdout, stderr }),
                            RuntimeFailure: (failure) => Effect.fail(fromSandbox('check', 'read-scenarios')(failure)),
                        }),
                    )
            }),
            randomUUID(),
        ),
    )

    if (check._tag === 'timed-out') {
        return { _tag: 'plan-failed', detail: `reading the scenarios timed out after ${check.timeoutMs} ms` } as const
    }

    return yield* scenarios.read(check).pipe(
        Effect.flatMap((found) => planAcceptance(found)),
        Effect.map((plan) => ({ _tag: 'planned', plan }) as const),
        Effect.catchTags({
            'spec-error': (error) => Effect.succeed({ _tag: 'plan-failed', detail: error.detail } as const),
            'acceptance-plan-error': (error: AcceptancePlanError) =>
                Effect.succeed({
                    _tag: 'plan-failed',
                    detail: `scenarios share a token: ${error.clashes.map((clash) => clash.id).join(', ')}`,
                } as const),
        }),
    )
})

type DeclaredList = readonly { readonly id: string; readonly reason: string }[] | undefined

const mapOf = (declared: DeclaredList) => new Map((declared ?? []).map(({ id, reason }) => [id, reason]))

const declaredOf = (tests: { readonly declared?: DeclaredList; readonly preserved?: DeclaredList } | undefined) => ({
    notTestable: mapOf(tests?.declared),
    preserved: mapOf(tests?.preserved),
})

const listOf = (declared: ReadonlyMap<string, string>) => [...declared].map(([id, reason]) => ({ id, reason }))

const readDeclarations = (
    received: { readonly declaration: string | void; readonly preserved: string | void },
    items: AcceptancePlan['items'],
):
    | { readonly _tag: 'declared'; readonly value: Declarations }
    | { readonly _tag: 'invalid'; readonly path: string; readonly detail: string } => {
    const notTestable =
        typeof received.declaration === 'string' ? parseDeclaration(received.declaration, items) : NOTHING_PARSED

    if (notTestable._tag === 'invalid') {
        return { _tag: 'invalid', path: DECLARATION, detail: notTestable.detail }
    }

    const preserved =
        typeof received.preserved === 'string'
            ? parseDeclaration(received.preserved, items, PRESERVED, notTestable.reasons)
            : NOTHING_PARSED

    if (preserved._tag === 'invalid') {
        return { _tag: 'invalid', path: PRESERVED, detail: preserved.detail }
    }

    return { _tag: 'declared', value: { notTestable: notTestable.reasons, preserved: preserved.reasons } }
}

const NOTHING_PARSED = { _tag: 'declared', reasons: new Map<string, string>() } as const

const judge = (plan: AcceptancePlan, base: RunResults, head: RunResults, declared: Declarations) => ({
    items: plan.items.map((item) => judgeItem(item, base, head, declared)),
    orphans: orphansOf(plan.items, head),
})

const detailOf = (base: RunResults, head: RunResults) => {
    if (head._tag === 'blocked') {
        return head.detail
    }

    return base._tag === 'blocked' ? `base: ${base.detail}` : undefined
}

export const runVerify = Effect.fn('verify.run')(function* (input: VerifyInput) {
    const invalid = validate(input)

    if (invalid !== undefined) {
        return yield* stageFailure('input', invalid)
    }

    const repository = resolve(input.repository)
    const recorded = yield* loadVerify(input.id)
    const previous = Option.filter(recorded, (run) => run.progress.base === input.base)

    if (
        Option.isSome(previous) &&
        previous.value.status === 'finished' &&
        previous.value.progress.head === input.head
    ) {
        const outcome = restoreOutcome(input.id, previous.value.progress)

        if (Option.isSome(outcome)) {
            return outcome.value
        }
    }

    const save = makeVerifyJournal(
        input.id,
        Option.map(recorded, (run) => run.revision),
    )
    const ended = (disposition: Record<string, unknown> & { readonly _tag: string }) =>
        ({ id: input.id, base: input.base, head: input.head, ...disposition }) as VerifyOutcome

    const run = Effect.gen(function* () {
        const directory = yield* scratchDirectory
        const resumable = Option.filter(
            previous,
            (stored) => stored.status === 'paused' && stored.progress.head === input.head,
        )
        const source = yield* seedSource(
            directory,
            repository,
            input.head,
            Option.flatMap(resumable, (stored) => stored.progress.checkpoint),
        )
        yield* git('scratch', source, 'seed-verify-base', fetchArgs(repository, input.base))
        const spec = yield* Spec
        const earlierCommit = Option.getOrUndefined(recorded)?.progress.published
        let progress: VerifyProgress = {
            base: input.base,
            head: input.head,
            planDigest: '',
            plan: [],
            repairs: 0,
            rounds: [],
            junit: new Map(),
            checkpoint: Option.none(),
            session: Option.none(),
            ...Option.match(previous, {
                onNone: () => ({}),
                onSome: (stored) => ({ rounds: stored.progress.rounds, junit: stored.progress.junit }),
            }),
            ...(earlierCommit !== undefined && { published: earlierCommit }),
        }

        const finish = Effect.fnUntraced(function* (outcome: VerifyOutcome) {
            const status = outcome._tag === 'quota' ? 'paused' : 'finished'
            yield* save(status, progress, Option.some(outcome))

            return outcome
        })

        if (!(yield* hasPath(source, input.head, spec.implementation(input.id).directory, true))) {
            return yield* finish(ended({ _tag: 'skipped' }))
        }

        const planned = yield* readPlan(input, source)

        if (planned._tag === 'plan-failed') {
            return yield* finish(ended(planned))
        }

        const { plan } = planned
        const retired = yield* retiredTests(source, input.head, input.acceptance.paths, plan.retired)
        const retiredPaths = retired.map((file) => file.path)

        const round = progress.rounds.length + 1

        const record = (label: 'base' | 'head' | 'regression', junit: string | undefined) => {
            if (junit !== undefined) {
                progress = { ...progress, junit: new Map([...progress.junit, [`${round}-${label}.xml`, junit]]) }
            }
        }

        const runEarlier = Effect.fnUntraced(function* () {
            const files = yield* earlierTests(source, input.head, input.acceptance.paths, [
                ...(progress.tests?.files ?? []),
                ...retired,
            ])

            if (files.length === 0) {
                return
            }

            const tree = yield* overlayTree(directory, source, input.head, [], retired)
            const run = yield* runTests(input, 'regression', directory, source, tree, files)
            record('regression', run.junit)

            return run
        })

        const checkSpec = Effect.fnUntraced(function* (items: readonly ItemVerdict[]) {
            if (Option.isNone(input.conformance)) {
                return
            }

            const check = input.conformance.value

            if (!(yield* hasPath(source, input.head, check.directory, true))) {
                return
            }

            return yield* checkConformance({
                input,
                repository,
                source,
                base: input.base,
                head: input.head,
                check,
                acceptance: input.acceptance.paths,
                scenarios: plan.items.map((item) => ({
                    id: item.id,
                    capability: item.capability,
                    requirement: item.requirement,
                    scenario: item.scenario,
                    verdict: items.find((verdict) => verdict.id === item.id)?.verdict ?? 'missing',
                })),
            })
        })

        let disputes: readonly DisputeRecord[] = []
        let rewrite: readonly DisputeRecord[] = []

        const conclude = Effect.fnUntraced(function* (
            base: RunResults,
            head: RunResults,
            verdicts: ReturnType<typeof judge>,
            tests: Option.Option<{ readonly branch: string; readonly commit: string }>,
        ) {
            const earlierRun = head._tag === 'ran' ? yield* runEarlier() : undefined
            const earlier = earlierRun?.results
            const regressions =
                earlierRun === undefined ? [] : regressionsOf(progress.plan, earlierRun.results, earlierRun.failures)
            const isEarlierBlocked = earlier?._tag === 'blocked'
            const conformance = head._tag === 'ran' ? yield* checkSpec(verdicts.items) : undefined

            if (conformance === 'quota') {
                const { pending: _pending, ...settled } = progress
                progress = settled

                return yield* finish(ended({ _tag: 'quota' }))
            }

            const outcome = outcomeOf(verdicts.items, regressions, isEarlierBlocked, seriousCount(conformance))
            const detail =
                detailOf(base, head) ?? (earlier?._tag === 'blocked' ? `regression run: ${earlier.detail}` : undefined)
            const found = {
                ...(regressions.length > 0 && { regressions }),
                ...(retired.length > 0 && { retired: retiredPaths }),
                ...(disputes.length > 0 && { disputes }),
                ...(conformance !== undefined && { conformance }),
            }
            const { pending: _pending, retired: _retired, ...settled } = progress
            progress = {
                ...settled,
                ...(retired.length > 0 && { retired }),
                rounds: [
                    ...progress.rounds,
                    { head: input.head, outcome, ...verdicts, ...found, ...(detail !== undefined && { detail }) },
                ],
            }

            return yield* finish(
                ended({
                    _tag: outcome,
                    ...verdicts,
                    ...found,
                    ...Option.match(tests, { onNone: () => ({}), onSome: (published) => ({ tests: published }) }),
                    ...(detail !== undefined && { detail }),
                }),
            )
        })

        const retireOnly = Effect.fnUntraced(function* () {
            const tree = yield* overlayTree(directory, source, input.head, [], retired)
            const published = yield* publishTree(
                { ...input, base: input.head },
                repository,
                source,
                tree,
                `loopfab/verify/${input.id}`,
                Option.fromNullishOr(progress.published),
            )

            if (published._tag !== 'published') {
                return yield* finish(ended({ _tag: 'branch-conflict' }))
            }

            progress = {
                ...progress,
                planDigest: plan.digest,
                plan: [],
                tests: { candidate: input.head, files: [] },
                published: published.commit,
            }
            const empty: RunResults = { _tag: 'ran', results: new Map() }

            return yield* conclude(
                empty,
                empty,
                judge(plan, empty, empty, NO_DECLARATIONS),
                Option.some({ branch: published.branch, commit: published.commit }),
            )
        })

        if (plan.items.length === 0) {
            return yield* retired.length === 0 ? finish(ended({ _tag: 'skipped' })) : retireOnly()
        }

        const frozen = Option.filter(
            previous,
            (stored) =>
                stored.progress.planDigest === plan.digest &&
                stored.progress.tests !== undefined &&
                stored.progress.published !== undefined &&
                stored.progress.baseResults !== undefined &&
                stored.progress.pending === undefined,
        )

        const ruleDisputes = (
            valid: readonly Dispute[],
            files: readonly AcceptanceFile[],
            previous: readonly ItemVerdict[],
        ) =>
            Effect.scoped(
                Effect.gen(function* () {
                    const tests = yield* Effect.forEach(files, (file) =>
                        git('input', source, 'read-frozen-test', ['cat-file', 'blob', file.blob]).pipe(
                            Effect.map((output) => ({ path: file.path, source: output.toString('utf8') })),
                        ),
                    )
                    const evidence: DisputeEvidence[] = []

                    for (const dispute of valid) {
                        const item = plan.items.find((candidate) => candidate.id === dispute.id)

                        if (item !== undefined) {
                            evidence.push({
                                dispute,
                                item,
                                tests: tests.filter((test) => test.source.includes(dispute.id)),
                                failure: previous.find((verdict) => verdict.id === dispute.id)?.message ?? '',
                            })
                        }
                    }

                    const turnDirectory = yield* scratchDirectory
                    const turnSource = yield* seedSource(turnDirectory, repository, input.head)
                    const attemptInput = { ...input, base: input.head }
                    const judging = yield* openSession(attemptInput, turnSource, Option.none(), Option.none())
                    const capture = yield* captureCandidate(
                        attemptInput,
                        judging,
                        rulingPrompt(evidence),
                        turnDirectory,
                    )

                    if (capture._tag === 'quota' || capture._tag === 'agent-error') {
                        return { _tag: 'ended', outcome: capture } as const
                    }

                    if (capture._tag === 'no-changes') {
                        return { _tag: 'ruled', rulings: readRulings('', valid) } as const
                    }

                    const { commit } = capture.bundle
                    const isFetched = yield* fetchCandidate(turnSource, input.head, capture.bundle.hostPath, commit)
                    const text =
                        isFetched && (yield* hasPath(turnSource, commit, RULINGS, false))
                            ? (yield* git('input', turnSource, 'read-rulings', [
                                  'cat-file',
                                  'blob',
                                  `${commit}:${RULINGS}`,
                              ])).toString('utf8')
                            : ''

                    return { _tag: 'ruled', rulings: readRulings(text, valid) } as const
                }),
            )

        if (Option.isSome(frozen)) {
            const stored = frozen.value.progress
            const files = stored.tests?.files ?? []
            const baseResults = stored.baseResults ?? { _tag: 'blocked', detail: 'no base run was recorded' }
            const declared = declaredOf(stored.tests)
            const branch = `loopfab/verify/${input.id}`
            const published = { branch, commit: stored.published ?? '' }
            progress = { ...progress, ...stored, head: input.head, junit: progress.junit, checkpoint: Option.none() }

            for (const file of files) {
                if (yield* hasPath(source, input.head, file.path, false)) {
                    const head: RunResults = { _tag: 'blocked', detail: `${file.path} already exists at the new head` }

                    return yield* conclude(
                        baseResults,
                        head,
                        judge(plan, baseResults, head, declared),
                        Option.some(published),
                    )
                }
            }

            yield* git('scratch', source, 'seed-frozen-tests', fetchArgs(repository, published.commit))
            const previousItems = stored.rounds.at(-1)?.items ?? []
            const argued =
                input.disputes === undefined
                    ? { valid: [], rejected: [] }
                    : checkDisputes(input.disputes, plan.items, previousItems)
            disputes = argued.rejected

            if (argued.valid.length > 0) {
                const ruled = yield* ruleDisputes(argued.valid, files, previousItems)

                if (ruled._tag === 'ended') {
                    return yield* finish(ended(ruled.outcome))
                }

                disputes = [...ruled.rulings, ...argued.rejected]

                if (ruled.rulings.some((ruling) => ruling.ruling === 'spec-ambiguous')) {
                    return yield* finish(ended({ _tag: 'plan-disputed', disputes }))
                }

                rewrite = ruled.rulings.filter((ruling) => ruling.ruling === 'test-wrong')
            }

            const tree = yield* overlayTree(directory, source, input.head, files, retired)

            if (rewrite.length === 0) {
                const headRun = yield* runTests(input, 'head', directory, source, tree, files)
                record('head', headRun.junit)
                const judged = judge(plan, baseResults, headRun.results, declared)

                return yield* conclude(
                    baseResults,
                    headRun.results,
                    { ...judged, items: failLostItems(judged.items, stored.rounds, headRun.failures) },
                    Option.some(published),
                )
            }

            const start = yield* makeCommit(
                'check',
                { ...input, base: input.head },
                source,
                tree,
                'loopfab frozen acceptance tests',
            )
            yield* git('scratch', source, 'select-frozen-tests', ['update-ref', 'refs/heads/checkpoint', start])
            yield* git('state', repository, 'keep-frozen-tests', fetchArgs(source, start))
            progress = {
                ...progress,
                repairs: 0,
                checkpoint: Option.some(start),
                session: Option.none(),
                pending: rewritePrompt(
                    writePrompt(plan.items, input.acceptance.paths, input.acceptance.command, retiredPaths),
                    plan.items,
                    rewrite,
                ),
            }
        }

        progress = {
            ...progress,
            planDigest: plan.digest,
            plan: plan.items,
            ...Option.match(rewrite.length > 0 ? Option.none() : resumable, {
                onNone: () => ({}),
                onSome: (stored) =>
                    stored.progress.planDigest === plan.digest
                        ? {
                              repairs: stored.progress.repairs,
                              ...(stored.progress.pending !== undefined && { pending: stored.progress.pending }),
                              checkpoint: stored.progress.checkpoint,
                              session: stored.progress.session,
                          }
                        : {},
            }),
        }
        yield* save('running', progress)

        const attemptInput = { ...input, base: input.head }
        const session = yield* openSession(attemptInput, source, progress.checkpoint, progress.session)

        const attempt = (prompt: string) =>
            Effect.scoped(
                Effect.gen(function* () {
                    const turnDirectory = yield* scratchDirectory
                    const turnSource = yield* seedSource(turnDirectory, repository, input.head)
                    yield* git('scratch', turnSource, 'seed-verify-base', fetchArgs(repository, input.base))
                    const retry = Effect.fnUntraced(function* (
                        turnSource: string,
                        prompt: string,
                        commit: Option.Option<string>,
                    ) {
                        const checkpoint = yield* keepCheckpoint(repository, session, turnSource, commit)
                        progress = { ...progress, ...checkpoint, repairs: progress.repairs + 1, pending: prompt }
                        yield* save('running', progress)

                        return { _tag: 'repair' } as const
                    })
                    const capture = yield* captureCandidate(attemptInput, session, prompt, turnDirectory)

                    if (capture._tag === 'quota' || capture._tag === 'agent-error') {
                        return { _tag: 'ended', outcome: ended(capture) } as const
                    }

                    const canRepair = progress.repairs < input.maxRepairs

                    if (capture._tag === 'no-changes') {
                        return canRepair
                            ? yield* retry(
                                  turnSource,
                                  rejectionPrompt('no test files were added', input.acceptance.paths),
                                  Option.none(),
                              )
                            : ({ _tag: 'ended', outcome: ended({ _tag: 'invalid-candidate' }) } as const)
                    }

                    const { commit } = capture.bundle

                    if (!(yield* fetchCandidate(turnSource, input.head, capture.bundle.hostPath, commit))) {
                        return { _tag: 'ended', outcome: ended({ _tag: 'invalid-candidate' }) } as const
                    }

                    yield* git(
                        'state',
                        repository,
                        'keep-candidate',
                        fetchArgs(turnSource, `+${commit}:${candidateReference(input.id, commit)}`),
                    )
                    const received = yield* intakeCandidate(turnSource, input.head, commit, input.acceptance.paths)
                    const declaration =
                        received._tag === 'accepted'
                            ? readDeclarations(received, plan.items)
                            : ({ _tag: 'declared', value: NO_DECLARATIONS } as const)
                    const intake =
                        declaration._tag === 'invalid'
                            ? ({ _tag: 'rejected', path: declaration.path, detail: declaration.detail } as const)
                            : received

                    if (intake._tag === 'rejected') {
                        return canRepair
                            ? yield* retry(
                                  turnSource,
                                  rejectionPrompt(intake.detail, input.acceptance.paths),
                                  Option.some(commit),
                              )
                            : ({
                                  _tag: 'ended',
                                  outcome: ended({
                                      _tag: 'invalid-candidate',
                                      ...(intake.path !== '' && { path: intake.path }),
                                  }),
                              } as const)
                    }

                    const files: readonly AcceptanceFile[] = intake.files
                    const baseTree = yield* overlayTree(turnDirectory, turnSource, input.base, files, retired)
                    const headTree = yield* overlayTree(turnDirectory, turnSource, input.head, files, retired)
                    const baseRun = yield* runTests(input, 'base', turnDirectory, turnSource, baseTree, files)
                    const headRun = yield* runTests(input, 'head', turnDirectory, turnSource, headTree, files)
                    const declared = declaration._tag === 'declared' ? declaration.value : NO_DECLARATIONS
                    const verdicts = judge(plan, baseRun.results, headRun.results, declared)
                    const weak: readonly ItemVerdict[] = verdicts.items.filter(
                        (verdict) => requiresRepair(verdict) && verdict.reason !== 'base-unusable',
                    )

                    if (canRepair && weak.length > 0 && headRun.results._tag === 'ran') {
                        return yield* retry(turnSource, repairPrompt(plan.items, weak), Option.some(commit))
                    }

                    record('base', baseRun.junit)
                    record('head', headRun.junit)
                    progress = {
                        ...progress,
                        tests: {
                            candidate: commit,
                            files,
                            ...(declared.notTestable.size > 0 && { declared: listOf(declared.notTestable) }),
                            ...(declared.preserved.size > 0 && { preserved: listOf(declared.preserved) }),
                        },
                        baseResults: baseRun.results,
                    }
                    const published = yield* publishTree(
                        attemptInput,
                        repository,
                        turnSource,
                        headTree,
                        `loopfab/verify/${input.id}`,
                        Option.fromNullishOr(progress.published),
                    )

                    if (published._tag !== 'published') {
                        const { tests: _tests, baseResults: _baseResults, ...dropped } = progress
                        progress = dropped

                        return { _tag: 'ended', outcome: ended({ _tag: 'branch-conflict' }) } as const
                    }

                    progress = { ...progress, published: published.commit }

                    return {
                        _tag: 'concluded',
                        base: baseRun.results,
                        head: headRun.results,
                        verdicts,
                        tests: { branch: published.branch, commit: published.commit },
                    } as const
                }),
            )

        let step = yield* attempt(
            progress.pending ?? writePrompt(plan.items, input.acceptance.paths, input.acceptance.command, retiredPaths),
        )

        while (step._tag === 'repair') {
            step = yield* attempt(progress.pending ?? '')
        }

        if (step._tag === 'ended') {
            if (step.outcome._tag !== 'quota') {
                const { pending: _pending, ...settled } = progress
                progress = settled
            }

            return yield* finish(step.outcome)
        }

        return yield* conclude(step.base, step.head, step.verdicts, Option.some(step.tests))
    })

    return yield* Effect.scoped(run)
})
