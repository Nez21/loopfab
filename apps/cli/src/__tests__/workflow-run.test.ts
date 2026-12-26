import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import type { ArchiveInput, ArchiveOutcome } from '@loopfab/archive'
import { StageFailure, runBuild } from '@loopfab/build'
import type { BuildInput, BuildOutcome } from '@loopfab/build'
import { Agent, EventReporter, RunState } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { ReviewRefused } from '@loopfab/review'
import type { ReviewInput, ReviewOutcome } from '@loopfab/review'
import { Sandbox } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import type { ScriptInput, ScriptOutcome } from '@loopfab/script'
import type { SpecInput, SpecOutcome } from '@loopfab/spec'
import type { VerifyInput, VerifyOutcome } from '@loopfab/verify'
import { Effect, Layer, Option, Stream, Terminal } from 'effect'
import { TestClock } from 'effect/testing'

import type { Ask } from '../ask.ts'
import { outsideCommits, showEvidence } from '../evidence.ts'
import { runWithOutput } from '../output.ts'
import type { Review } from '../review.ts'
import type { Build } from '../run.ts'
import type { SpecStation } from '../spec.ts'
import { showStatus } from '../status.ts'
import { failedOutputLines, describeStepRun, workflowExitCode } from '../summary.ts'
import { runWorkflow } from '../workflow-run.ts'
import type { StepRecord, WorkflowRequest, WorkflowStations } from '../workflow-run.ts'

import { repositoryFixture, write } from './fixture.ts'

const sandbox = makeSandboxFake().layer
const SPEC_COMMIT = (round: number) => String(round).repeat(40)
const BUILD_COMMIT = 'b'.repeat(40)
const CANDIDATE_REF = 'refs/heads/loopfab-candidate'
const ARCHIVE_COMMIT = 'a'.repeat(40)

const mark = (id: string) =>
    Effect.gen(function* () {
        const state = yield* RunState
        const stored = yield* state.load(id)
        yield* state.save(
            id,
            { status: 'finished', checkpoint: Option.none(), files: new Map() },
            Option.map(stored, (run) => run.revision),
        )
    }).pipe(Effect.orDie)

type Reply = object | ((call: number) => object | StageFailure | ReviewRefused)

const RETIRED_FILE = { path: 'tests/acceptance/old.test.ts', mode: '100644', blob: 'f'.repeat(40) }
const archived = { _tag: 'archived', branch: 'loopfab/build/fix-widget', commit: ARCHIVE_COMMIT, tests: 0, removed: 0 }
const reviewClean = { _tag: 'clean' }
const verifyPassed = { _tag: 'passed', items: [], orphans: [] }
const verifyFailed = {
    _tag: 'failed',
    items: [
        { id: 'sc:600dcafe', verdict: 'pass' },
        { id: 'sc:0badf00d', verdict: 'fail', message: 'expected Hello, Ada' },
    ],
    orphans: [],
}

const verifyFailing = (count: number) => ({
    _tag: 'failed',
    items: Array.from({ length: count }, (_, index) => ({
        id: `sc:${String(index).padStart(8, '0')}`,
        verdict: 'fail',
    })),
    orphans: [],
})

interface FakeOptions {
    readonly script?: Reply
    readonly shouldMark?: boolean
    readonly archive?: Reply
    readonly review?: Reply
    readonly verify?: Reply
}

const TEST_FILE = { path: 'tests/acceptance/a.test.js', mode: '100644', blob: 'b'.repeat(40) }

function recordingVerify(
    verify: WorkflowStations['verify'],
    extra: Record<string, unknown> = {},
): WorkflowStations['verify'] {
    return (input) =>
        Effect.gen(function* () {
            const state = yield* RunState
            const progress = {
                version: 1,
                base: input.base,
                head: input.head,
                planDigest: 'd',
                plan: [],
                repairs: 0,
                rounds: [],
                outcome: { _tag: 'passed', items: [], orphans: [] },
                ...extra,
            }

            yield* state
                .save(
                    input.id,
                    {
                        status: 'finished',
                        checkpoint: Option.none(),
                        files: new Map([['progress.json', new TextEncoder().encode(JSON.stringify(progress))]]),
                    },
                    Option.none(),
                )
                .pipe(Effect.orDie)

            return yield* verify(input)
        })
}

function stations(
    spec: Reply,
    build: Reply,
    {
        shouldMark = true,
        archive = archived,
        review = reviewClean,
        verify = verifyPassed,
        script = { _tag: 'passed' },
    }: FakeOptions = {},
) {
    const reviewInputs: ReviewInput[] = []
    const specInputs: SpecInput[] = []
    const buildInputs: BuildInput[] = []
    const archiveInputs: ArchiveInput[] = []
    const verifyInputs: VerifyInput[] = []
    const scriptInputs: ScriptInput[] = []
    const reply = (respond: Reply, call: number) => (typeof respond === 'function' ? respond(call) : respond)

    const specStation: SpecStation = (input) =>
        Effect.gen(function* () {
            specInputs.push(input)

            if (shouldMark) {
                yield* mark(input.workItem.id)
            }

            const answer = reply(spec, specInputs.length)

            if (answer instanceof StageFailure) {
                return yield* answer
            }

            return {
                id: input.workItem.id,
                base: input.base,
                checks: [],
                candidates: [],
                reviews: [],
                ...answer,
            } as unknown as SpecOutcome
        })

    const buildStation: Build = (input) =>
        Effect.gen(function* () {
            buildInputs.push(input)

            if (shouldMark) {
                yield* mark(input.workItem.id)
            }

            const answer = reply(build, buildInputs.length)

            if (answer instanceof StageFailure) {
                return yield* answer
            }

            return {
                id: input.workItem.id,
                base: input.base,
                checks: [],
                candidates: [],
                ...answer,
            } as unknown as BuildOutcome
        })

    const archiveStation: WorkflowStations['archive'] = (input) =>
        Effect.gen(function* () {
            archiveInputs.push(input)
            const answer = reply(archive, archiveInputs.length)

            if (answer instanceof StageFailure) {
                return yield* answer
            }

            return answer as ArchiveOutcome
        })

    const scriptStation: WorkflowStations['script'] = (input) =>
        Effect.gen(function* () {
            scriptInputs.push(input)
            const answer = reply(script, scriptInputs.length)

            if (answer instanceof StageFailure) {
                return yield* answer
            }

            return answer as ScriptOutcome
        })

    const reviewStation: Review = (input) =>
        Effect.gen(function* () {
            reviewInputs.push(input)
            const answer = reply(review, reviewInputs.length)

            if (answer instanceof StageFailure || answer instanceof ReviewRefused) {
                return yield* answer
            }

            return {
                base: input.base,
                head: input.head,
                grouping: 'fixed',
                groups: [],
                findings: [],
                unanchored: 0,
                outOfScope: 0,
                incompleteGroups: 0,
                dropped: [],
                rejectedDrops: 0,
                ...answer,
            } as unknown as ReviewOutcome
        })

    const verifyStation: WorkflowStations['verify'] = (input) =>
        Effect.gen(function* () {
            verifyInputs.push(input)
            const answer = reply(verify, verifyInputs.length)

            if (answer instanceof StageFailure) {
                return yield* answer
            }

            return { id: input.id, base: input.base, head: input.head, ...answer } as unknown as VerifyOutcome
        })

    return {
        stations: {
            spec: specStation,
            build: buildStation,
            archive: archiveStation,
            review: reviewStation,
            verify: verifyStation,
            script: scriptStation,
        },
        scriptInputs,
        reviewInputs,
        verifyInputs,
        specInputs,
        buildInputs,
        archiveInputs,
    }
}

const specPublished = (round: number) => ({
    _tag: 'published',
    branch: 'loopfab/spec/fix-widget',
    commit: SPEC_COMMIT(round),
})
const buildPublished = {
    _tag: 'published',
    branch: 'loopfab/build/fix-widget',
    commit: BUILD_COMMIT,
    check: { _tag: 'exited', exitCode: 0, stdout: '', stderr: '' },
    dependencyFiles: [],
}
const checkFailed = {
    _tag: 'check-failed',
    check: { _tag: 'exited', exitCode: 1, stdout: 'not ok 1 - farewell', stderr: 'AssertionError' },
}
const question = { question: 'Which widget?', options: ['left', 'right'] }

function workflowFixture(context: Parameters<typeof repositoryFixture>[0], workflow = 'feature') {
    const fixture = repositoryFixture(context)
    const { maxRepairs: _maxRepairs, ...agent } = fixture.request
    const request: WorkflowRequest = {
        ...agent,
        workflow,
        acceptance: Option.some('node --test'),
        answers: Option.none(),
    }
    const references = () =>
        fixture
            .git('for-each-ref', '--format=%(refname)', 'refs/loopfab/runs')
            .split('\n')
            .filter((line) => line !== '')
    const record = () => JSON.parse(fixture.git('show', 'refs/loopfab/runs/workflow/fix-widget:files/workflow.json'))

    return { ...fixture, request, references, record }
}

const none = Option.none<Ask>()

const runAll = (request: WorkflowRequest, given: WorkflowStations, ask: Option.Option<Ask> = none) =>
    runWorkflow(request, given, ask).pipe(Effect.map((ran) => ran.result))

const skillText = (name: string) => `---\nname: ${name}\ndescription: Use it.\n---\n`

describe('runWorkflow', () => {
    it.effect('runs the feature workflow from spec to build on the spec commit', (context) =>
        Effect.gen(function* () {
            const { request, base, references, record } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished)

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done', last: Option.some({ step: 'archive' }) })
            expect(fake.specInputs[0]).toMatchObject({
                base,
                feedback: Option.none(),
                message: 'loopfab spec: fix-widget',
            })
            expect(fake.buildInputs[0]).toMatchObject({
                base: SPEC_COMMIT(1),
                fixed: Option.some({ directory: 'openspec/changes/fix-widget', editable: ['tasks.md'] }),
                check: { command: 'node --test', timeoutMs: 1000 },
            })
            expect(fake.buildInputs[0]?.workItem.body).toContain('openspec/changes/fix-widget')
            expect(references()).toEqual([
                'refs/loopfab/runs/feature-build-1/fix-widget',
                'refs/loopfab/runs/feature-spec-1/fix-widget',
                'refs/loopfab/runs/workflow/fix-widget',
            ])
            expect(record()).toMatchObject({
                workflow: 'feature',
                base,
                end: 'done',
                steps: [
                    {
                        step: 'spec',
                        stage: 'spec',
                        namespace: 'feature-spec-1',
                        outcome: 'published',
                        commit: SPEC_COMMIT(1),
                    },
                    {
                        step: 'build',
                        stage: 'build',
                        namespace: 'feature-build-1',
                        outcome: 'published',
                        commit: BUILD_COMMIT,
                    },
                    { step: 'review', stage: 'review', namespace: 'feature-review-1', outcome: 'clean' },
                    { step: 'verify', stage: 'verify', namespace: 'feature-verify', outcome: 'passed' },
                    { step: 'archive', stage: 'archive', outcome: 'archived', commit: ARCHIVE_COMMIT },
                ],
            })
            expect(fake.verifyInputs).toEqual([
                expect.objectContaining({
                    id: 'fix-widget',
                    base,
                    head: BUILD_COMMIT,
                    acceptance: expect.objectContaining({ command: 'node --test' }),
                    maxRepairs: 1,
                }),
            ])
            expect(fake.reviewInputs).toEqual([
                expect.objectContaining({ id: 'fix-widget', base: SPEC_COMMIT(1), head: BUILD_COMMIT, rounds: 2 }),
            ])
            expect(fake.archiveInputs).toEqual([
                expect.objectContaining({
                    id: 'fix-widget',
                    base: BUILD_COMMIT,
                    branch: 'loopfab/build/fix-widget',
                    image: request.agentImage.pipe(Option.getOrThrow),
                    timeoutMs: 300_000,
                    message: 'loopfab archive: fix-widget',
                    tests: Option.none(),
                }),
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('revises the spec with the failed build and builds the revision', (context) =>
        Effect.gen(function* () {
            const { request, references } = workflowFixture(context)
            const fake = stations(
                (call) => specPublished(call),
                (call) => (call === 1 ? checkFailed : buildPublished),
            )

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs).toHaveLength(2)
            expect(fake.specInputs[1]?.base).toBe(SPEC_COMMIT(1))
            const feedback = Option.getOrThrow(fake.specInputs[1]!.feedback)
            expect(feedback).toContain('check-failed: check exited 1')
            expect(feedback).toContain('not ok 1 - farewell')
            expect(feedback).toContain('AssertionError')
            expect(fake.buildInputs[1]?.base).toBe(SPEC_COMMIT(2))
            expect(references()).toContain('refs/loopfab/runs/feature-revise-1/fix-widget')
            expect(references()).toContain('refs/loopfab/runs/feature-build-2/fix-widget')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('ends budget-exhausted when the revise loop uses every step', (context) =>
        Effect.gen(function* () {
            const { request, record } = workflowFixture(context)
            const fake = stations((call) => specPublished(call), checkFailed)

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'budget-exhausted', note: 'next step: revise' })
            expect(fake.specInputs.length + fake.buildInputs.length).toBe(12)
            expect(record().end).toBe('budget-exhausted')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops on an outcome without a route', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations({ _tag: 'review-failed', reason: 'repairs-exhausted' }, buildPublished)

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'stop', last: Option.some({ step: 'spec' }) })
            expect(fake.buildInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('pauses on quota and continues the same step on rerun', (context) =>
        Effect.gen(function* () {
            const { request, git, record } = workflowFixture(context)
            const fake = stations(specPublished(1), (call) => (call === 1 ? { _tag: 'quota' } : buildPublished))

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'paused' })
            expect(git('log', '-1', '--format=%s', 'refs/loopfab/runs/workflow/fix-widget')).toContain('paused')
            git('commit', '--allow-empty', '-m', 'moved on')

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs).toHaveLength(1)
            expect(fake.buildInputs.map((input) => input.base)).toEqual([SPEC_COMMIT(1), SPEC_COMMIT(1)])
            expect(record().steps).toHaveLength(5)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('pauses on questions and passes answers to the same step', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(
                (call) =>
                    call === 1 ? { _tag: 'questions', questions: [question], planning: undefined } : specPublished(1),
                buildPublished,
            )

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'paused',
                last: { stage: 'spec', outcome: { _tag: 'questions' } },
            })
            const result = yield* runAll({ ...request, answers: Option.some('left') }, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs.map((input) => input.answers)).toEqual([Option.none(), Option.some('left')])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('asks in the terminal and continues in the same command', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(
                (call) =>
                    call === 1 ? { _tag: 'questions', questions: [question], planning: undefined } : specPublished(1),
                buildPublished,
            )
            const result = yield* runAll(request, fake.stations, Option.some(answerRight))

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(Option.getOrThrow(fake.specInputs[1]!.answers)).toContain('right')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('retries a failed step on rerun', (context) =>
        Effect.gen(function* () {
            const { request, record } = workflowFixture(context)
            const failure = new StageFailure({ phase: 'check', operation: 'create-check-vm' })
            const fake = stations(specPublished(1), (call) => (call === 1 ? failure : buildPublished))

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'failed',
                step: 'build',
                failure: { operation: 'create-check-vm' },
            })
            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(record().steps.map((step: { namespace: string }) => step.namespace)).toEqual([
                'feature-spec-1',
                'feature-build-1',
                'feature-review-1',
                'feature-verify',
                undefined,
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('builds the issue on HEAD in the fix workflow', (context) =>
        Effect.gen(function* () {
            const { request, base } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs[0]).toMatchObject({
                base,
                fixed: Option.none(),
                workItem: { id: 'fix-widget', body: 'Fix the widget.\n' },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops a feedback step that has no build feedback', (context) =>
        Effect.gen(function* () {
            const { request, repository, git } = workflowFixture(context, 'polish')
            write(
                repository,
                '.loopfab/config.yaml',
                'version: 1\nworkflows:\n  polish:\n    start: revise\n    steps:\n      revise: { stage: spec, feedback: true }\n',
            )
            git('add', '.loopfab')
            git('commit', '-m', 'config')
            const fake = stations(specPublished(1), buildPublished)

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                note: 'step revise has no published spec and feedback',
            })
            expect(fake.specInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )
})

const answerRight: Ask = () => Effect.succeed(['right'])

const refusalOf = (request: WorkflowRequest, fake: ReturnType<typeof stations>) =>
    runWorkflow(request, fake.stations, none).pipe(
        Effect.flip,
        Effect.map((error) => (error._tag === 'Refused' ? error.reason : error._tag)),
    )

const outcome = (tag: string) => ({ _tag: tag }) as unknown as SpecOutcome

describe('runWorkflow refusals', () => {
    it.effect('refuses a finished workflow, another workflow and a changed issue', (context) =>
        Effect.gen(function* () {
            const { request, repository } = workflowFixture(context)
            const fake = stations(specPublished(1), (call) => (call === 1 ? { _tag: 'quota' } : buildPublished))
            yield* runAll(request, fake.stations, none)

            expect(yield* refusalOf({ ...request, workflow: 'fix' }, fake)).toBe(
                'run fix-widget was started with workflow feature',
            )
            write(repository, 'issues/fix-widget.md', 'Fix the other widget.\n')
            expect(yield* refusalOf(request, fake)).toBe('the issue changed since run fix-widget started')
            write(repository, 'issues/fix-widget.md', 'Fix the widget.\n')
            yield* runAll(request, fake.stations, none)
            expect(yield* refusalOf(request, fake)).toContain('workflow run fix-widget already finished (done)')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('needs an OpenSpec project only for a workflow with a spec step', (context) =>
        Effect.gen(function* () {
            const { git, request, references } = workflowFixture(context)
            git('rm', '--quiet', '-r', 'openspec')
            git('commit', '-m', 'remove openspec')
            const fake = stations(specPublished(1), buildPublished)

            const error = yield* runWorkflow(request, fake.stations, none).pipe(Effect.flip)

            expect(error).toMatchObject({ _tag: 'Refused', reason: expect.stringContaining('openspec init') })
            expect(references()).toEqual([])

            yield* runAll({ ...request, workflow: 'fix' }, fake.stations)

            expect(references()).toContain('refs/loopfab/runs/workflow/fix-widget')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses an unknown workflow and an existing stage branch', (context) =>
        Effect.gen(function* () {
            const { request, git } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* refusalOf({ ...request, workflow: 'deploy' }, fake)).toBe(
                'unknown workflow deploy; known: feature, fix',
            )
            git('branch', 'loopfab/spec/fix-widget')
            expect(yield* refusalOf(request, fake)).toBe('branch loopfab/spec/fix-widget already exists')
            expect(fake.specInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('workflow status and exit codes', () => {
    it.effect('lists and shows a paused workflow run', (context) =>
        Effect.gen(function* () {
            const { request, repository, base } = workflowFixture(context)
            const fake = stations(specPublished(1), { _tag: 'quota' }, { shouldMark: false })
            yield* runAll(request, fake.stations)

            expect(yield* showStatus(repository, Option.none())).toEqual(['workflow\tfix-widget\tpaused\tat build'])
            const listing = yield* showStatus(repository, Option.none())
            expect(yield* showStatus(repository, Option.none(), Option.some('workflow'))).toEqual(
                listing.filter((line) => line.startsWith('workflow\t')),
            )
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toEqual([
                'run: fix-widget',
                'stage: workflow',
                'workflow: feature',
                'status: paused',
                `base: ${base}`,
                `step 1: spec (spec) published at ${SPEC_COMMIT(1)}; history: git log refs/loopfab/runs/feature-spec-1/fix-widget`,
                'step 2: build (build) in progress; history: git log refs/loopfab/runs/feature-build-1/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it('maps workflow results to exit codes', () => {
        const spec = { step: 'spec', stage: 'spec' } as const
        const failure = new StageFailure({ phase: 'check', operation: 'run-check' })

        expect(workflowExitCode({ _tag: 'ended', end: 'done', last: Option.none() })).toBe(0)
        expect(workflowExitCode({ _tag: 'ended', end: 'stop', last: Option.none() })).toBe(4)
        expect(workflowExitCode({ _tag: 'ended', end: 'budget-exhausted', last: Option.none() })).toBe(4)
        expect(workflowExitCode({ _tag: 'paused', last: { ...spec, outcome: outcome('quota') } })).toBe(3)
        expect(workflowExitCode({ _tag: 'paused', last: { ...spec, outcome: outcome('questions') } })).toBe(5)
        expect(workflowExitCode({ _tag: 'failed', step: 'spec', failure })).toBe(1)
    })

    it('names the step and stage of an outcome', () => {
        const outcome = {
            _tag: 'gate-changed',
            path: 'package.json',
            id: 'a',
            base: 'b',
            checks: [],
            candidates: [],
        } as BuildOutcome

        expect(describeStepRun({ step: 'build', stage: 'build', outcome })).toBe(
            'step build (build): gate-changed: package.json',
        )
    })
})

const REVIEWED =
    'version: 1\nworkflows:\n  reviewed:\n    start: spec\n    steps:\n' +
    '      spec: { stage: spec, on: { published: approve, no-changes: approve } }\n' +
    '      approve: { gate: approval, on: { approved: build, rejected: revise } }\n' +
    '      revise: { stage: spec, feedback: true, on: { published: approve } }\n' +
    '      build: { stage: build, on: { published: done } }\n'

function reviewedFixture(context: Parameters<typeof repositoryFixture>[0], text = REVIEWED) {
    const fixture = workflowFixture(context, 'reviewed')
    write(fixture.repository, '.loopfab/config.yaml', text)
    fixture.git('add', '.loopfab')
    fixture.git('commit', '-m', 'config')

    return fixture
}

const replies =
    (...answers: string[]): Ask =>
    () =>
        Effect.succeed([answers.shift() ?? ''])

describe('approval gates', () => {
    it.effect('keeps the work item on a cancelled workflow prompt', (context) =>
        Effect.gen(function* () {
            const { request } = reviewedFixture(context)
            const fake = stations(specPublished(1), buildPublished)
            const events: unknown[] = []
            const result = yield* runWithOutput(
                true,
                'run',
                (channel, text) =>
                    Effect.sync(() => {
                        if (channel === 'stdout') {
                            events.push(JSON.parse(text))
                        }
                    }),
                () =>
                    runWorkflow(
                        request,
                        fake.stations,
                        Option.some(() => Effect.fail(new Terminal.QuitError())),
                    ).pipe(
                        Effect.catchTags({ Refused: Effect.die, WorkflowSaveFailure: Effect.die }),
                        Effect.as({ outcome: 'done', exitCode: 0 }),
                    ),
            ).pipe(Effect.flip)
            expect(result).toMatchObject({ code: 130 })
            expect(events.at(-1)).toMatchObject({
                type: 'command.ended',
                workItem: 'fix-widget',
                data: { outcome: 'interrupted', exitCode: 130 },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('asks for approval only after the pause is saved', (context) =>
        Effect.gen(function* () {
            const { request } = reviewedFixture(context)
            const fake = stations(specPublished(1), buildPublished)
            const events: RunEvent[] = []

            yield* runAll(request, fake.stations, none).pipe(
                Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
            )
            const paused = events.findIndex(
                (event) => event.type === 'run.state.saved' && event.data.status === 'paused',
            )
            const asked = events.findIndex((event) => event.type === 'question.asked')
            expect(paused).toBeGreaterThanOrEqual(0)
            expect(asked).toBeGreaterThan(paused)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('waits for approval and builds the approved spec on rerun', (context) =>
        Effect.gen(function* () {
            const { request, record } = reviewedFixture(context)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toEqual({
                _tag: 'awaiting-approval',
                step: 'approve',
                branch: 'loopfab/spec/fix-widget',
                commit: SPEC_COMMIT(1),
            })
            expect(record()).toMatchObject({ steps: [{ step: 'spec' }, { step: 'approve', stage: 'approval' }] })
            const events: RunEvent[] = []
            expect(
                yield* runAll({ ...request, answers: Option.some('  \n') }, fake.stations, none).pipe(
                    Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
                ),
            ).toMatchObject({ _tag: 'awaiting-approval' })
            expect(events).toContainEqual(
                expect.objectContaining({
                    type: 'question.asked',
                    data: expect.objectContaining({
                        questions: [
                            expect.objectContaining({ number: 1, question: expect.stringContaining('Approve') }),
                        ],
                    }),
                }),
            )
            expect(fake.buildInputs).toHaveLength(0)

            const result = yield* runAll({ ...request, answers: Option.some('YES\n') }, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs).toHaveLength(1)
            expect(fake.buildInputs[0]!.base).toBe(SPEC_COMMIT(1))
            expect(record().steps.map((step: { outcome?: string }) => step.outcome)).toEqual([
                'published',
                'approved',
                'published',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('revises the spec with the reasons of a rejection', (context) =>
        Effect.gen(function* () {
            const { request } = reviewedFixture(context)
            const fake = stations((call) => specPublished(call), buildPublished)
            const ask = replies('Name the widget right.', 'yes')

            const result = yield* runAll(request, fake.stations, Option.some(ask))

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs).toHaveLength(2)
            expect(Option.getOrThrow(fake.specInputs[1]!.feedback)).toBe(
                `The reviewer rejected loopfab/spec/fix-widget at ${SPEC_COMMIT(1)}:\n\nName the widget right.`,
            )
            expect(fake.buildInputs[0]!.base).toBe(SPEC_COMMIT(2))
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps gates out of the step budget', (context) =>
        Effect.gen(function* () {
            const { request } = reviewedFixture(
                context,
                REVIEWED.replace('start: spec', 'start: spec\n    maxSteps: 3'),
            )
            const fake = stations((call) => specPublished(call), buildPublished)

            const result = yield* runAll(request, fake.stations, Option.some(replies('Not yet.', 'yes')))

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.specInputs).toHaveLength(2)
            expect(fake.buildInputs).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops at a gate when nothing was published', (context) =>
        Effect.gen(function* () {
            const { request } = reviewedFixture(context)
            const fake = stations({ _tag: 'no-changes' }, buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                note: 'step approve has nothing to approve',
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows a waiting gate in status', (context) =>
        Effect.gen(function* () {
            const { request, repository } = reviewedFixture(context)
            yield* runAll(request, stations(specPublished(1), buildPublished, { shouldMark: false }).stations, none)

            expect(yield* showStatus(repository, Option.none())).toEqual(['workflow\tfix-widget\tpaused\tat approve'])
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toContain(
                `step 2: approve (approval) waiting for approval of loopfab/spec/fix-widget at ${SPEC_COMMIT(1)}`,
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it('exits 6 and describes a decision', () => {
        const decision = { _tag: 'rejected', branch: 'loopfab/spec/a', commit: 'c' } as const

        expect(workflowExitCode({ _tag: 'awaiting-approval', step: 'approve', branch: 'b', commit: 'c' })).toBe(6)
        expect(describeStepRun({ step: 'approve', stage: 'approval', outcome: decision })).toBe(
            'step approve (approval): rejected loopfab/spec/a at c',
        )
    })
})

const archiveFailed = {
    _tag: 'archive-failed',
    check: { _tag: 'exited', exitCode: 1, stdout: 'Task status: 1/2 tasks', stderr: '1 of 2 tasks are not done' },
}

const archiveStep = (outcome: object) =>
    describeStepRun({ step: 'archive', stage: 'archive', outcome: outcome as ArchiveOutcome })

describe('archive steps', () => {
    it.effect('ends the fix workflow done when the build has no change folder', (context) =>
        Effect.gen(function* () {
            const { request, base, record } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildPublished, { archive: { _tag: 'skipped' } })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'done',
                last: Option.some({ step: 'archive', stage: 'archive', outcome: { _tag: 'skipped' } }),
            })
            expect(fake.buildInputs[0]!.base).toBe(base)
            expect(fake.archiveInputs[0]!.base).toBe(BUILD_COMMIT)
            expect(record().steps.at(-1)).toEqual({ step: 'archive', stage: 'archive', outcome: 'skipped' })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops the feature workflow when the archive fails', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, { archive: archiveFailed })
            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'stop', last: Option.some({ step: 'archive' }) })
            expect(workflowExitCode(result)).toBe(4)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('retries an archive that failed on rerun without rebuilding', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const failure = new StageFailure({ phase: 'capture', operation: 'create-vm' })
            const fake = stations(specPublished(1), buildPublished, {
                archive: (call: number) => (call === 1 ? failure : archived),
            })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'failed', step: 'archive' })
            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs).toHaveLength(1)
            expect(fake.archiveInputs).toHaveLength(2)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops when nothing was built and keeps archive steps out of the budget', (context) =>
        Effect.gen(function* () {
            const config =
                'version: 1\nworkflows:\n  reviewed:\n    start: spec\n    maxSteps: 2\n    steps:\n' +
                '      spec: { stage: spec, on: { published: build, no-changes: archive } }\n' +
                '      build: { stage: build, on: { published: archive } }\n' +
                '      archive: { tool: archive, on: { archived: done } }\n'
            const built = reviewedFixture(context, config)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(built.request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.archiveInputs).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops at an archive step with no published build', (context) =>
        Effect.gen(function* () {
            const config =
                'version: 1\nworkflows:\n  reviewed:\n    start: spec\n    steps:\n' +
                '      spec: { stage: spec, on: { no-changes: archive } }\n' +
                '      archive: { tool: archive, on: { archived: done } }\n'
            const { request } = reviewedFixture(context, config)
            const fake = stations({ _tag: 'no-changes' }, buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                note: 'step archive has no published build to archive',
            })
            expect(fake.archiveInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it('describes archive outcomes and shows the output of a failed archive', () => {
        expect(archiveStep(archived)).toBe(
            `step archive (archive): archived loopfab/build/fix-widget at ${ARCHIVE_COMMIT}`,
        )
        expect(archiveStep({ ...archived, tests: 1, removed: 2 })).toBe(
            `step archive (archive): archived loopfab/build/fix-widget at ${ARCHIVE_COMMIT}; merged 1 acceptance test file(s); removed 2 acceptance test file(s)`,
        )
        expect(archiveStep({ _tag: 'skipped' })).toBe(
            'step archive (archive): skipped: the build has no change folder to archive',
        )
        expect(archiveStep(archiveFailed)).toBe('step archive (archive): archive-failed: the archive command exited 1')
        expect(archiveStep({ _tag: 'invalid-candidate', path: 'src/app.js' })).toBe(
            'step archive (archive): invalid-candidate: src/app.js',
        )
        expect(failedOutputLines(archiveFailed as ArchiveOutcome)).toEqual([
            '  1 of 2 tasks are not done',
            '  Task status: 1/2 tasks',
        ])
        expect(failedOutputLines(archived as ArchiveOutcome)).toEqual([])
    })
})

const FIX_COMMIT = 'c'.repeat(40)
const reviewFinding = {
    path: 'src/widget.ts',
    startLine: 3,
    endLine: 3,
    code: 'return total',
    severity: 'high',
    category: 'bug',
    message: 'The total skips the last item.',
}
const reviewFindings = { _tag: 'findings', findings: [reviewFinding] }
const CONFORMANCE = {
    status: 'checked',
    unanchored: 0,
    findings: [
        {
            dimension: 'completeness',
            severity: 'high',
            requirement: 'Show the name',
            message: 'The name is never shown.',
        },
    ],
}
const VERIFY_FIRST =
    'version: 1\nworkflows:\n  feature:\n    start: spec\n    steps:\n' +
    '      spec: { stage: spec, on: { published: build } }\n' +
    '      build: { stage: build, on: { published: verify } }\n' +
    '      verify: { stage: verify, on: { passed: review, failed: repair } }\n' +
    '      repair: { stage: build, feedback: true, maxRuns: 2, on: { published: verify } }\n' +
    '      review: { stage: review, on: { clean: archive, findings: fix } }\n' +
    '      fix: { stage: build, feedback: true, on: { published: verify } }\n' +
    '      archive: { tool: archive, on: { archived: done } }\n'

const buildThenFix = (call: number) => (call === 1 ? buildPublished : { ...buildPublished, commit: FIX_COMMIT })

const customWorkflow = (fixture: ReturnType<typeof workflowFixture>, yaml: string) => {
    write(fixture.repository, '.loopfab/config.yaml', `version: 1\nworkflows:\n${yaml}`)
    fixture.git('add', '.loopfab')
    fixture.git('commit', '-m', 'config')
}

const dependencyConfig = (changes: string, maxSteps = '') =>
    [
        'version: 1',
        'workflows:',
        '  deps:',
        '    start: build',
        `${maxSteps}    steps:`,
        '      build: { stage: build, on: { published: done } }',
        'dependencies:',
        '  key: [pnpm-lock.yaml]',
        '  cache: [/opt/pnpm-store]',
        `  changes: ${changes}`,
        '  fetch:',
        '    command: pnpm fetch',
        '    allow: [registry.npmjs.org:443]',
        '',
    ].join('\n')

function dependencyFixture(context: Parameters<typeof repositoryFixture>[0], text: string) {
    const fixture = workflowFixture(context, 'deps')
    write(fixture.repository, '.loopfab/config.yaml', text)
    fixture.git('add', '.loopfab')
    fixture.git('commit', '-m', 'config')

    return fixture
}

const lockChanged = (call: number) => ({
    ...buildPublished,
    commit: String(call).repeat(40),
    dependencyFiles: ['pnpm-lock.yaml'],
})

describe('dependency approval', () => {
    it.effect('waits for approval of changed key files and follows the build route on yes', (context) =>
        Effect.gen(function* () {
            const { request, record, repository } = dependencyFixture(context, dependencyConfig('approve'))
            const fake = stations(specPublished(1), lockChanged, { shouldMark: false })

            expect(yield* runAll(request, fake.stations, none)).toEqual({
                _tag: 'awaiting-approval',
                step: 'build',
                branch: 'loopfab/build/fix-widget',
                commit: '1'.repeat(40),
            })
            expect(record().steps).toEqual([
                expect.objectContaining({ step: 'build', stage: 'build', outcome: 'published' }),
                {
                    step: 'build',
                    stage: 'approval',
                    branch: 'loopfab/build/fix-widget',
                    commit: '1'.repeat(40),
                    dependencies: ['pnpm-lock.yaml'],
                },
            ])
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toContain(
                `step 2: build (approval) waiting for approval of loopfab/build/fix-widget at ${'1'.repeat(40)}; dependency files: pnpm-lock.yaml`,
            )

            const result = yield* runAll({ ...request, answers: Option.some('yes') }, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs).toHaveLength(1)
            expect(record().steps.at(-1)).toMatchObject({ stage: 'approval', outcome: 'approved' })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('asks about the changed files and revises the same build on a rejection', (context) =>
        Effect.gen(function* () {
            const { request } = dependencyFixture(context, dependencyConfig('approve'))
            const fake = stations(specPublished(1), lockChanged)
            const asked: string[] = []
            const ask: Ask = (questions) =>
                Effect.sync(() => {
                    asked.push(`${questions[0]!.question} ${questions[0]!.context}`)

                    return [asked.length === 1 ? 'use the built-in util.styleText instead of kleur' : 'yes']
                })

            const result = yield* runAll(request, fake.stations, Option.some(ask))

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(asked).toHaveLength(2)
            expect(asked[0]).toContain('pnpm-lock.yaml')
            expect(fake.buildInputs).toHaveLength(2)
            expect(fake.buildInputs[1]).toMatchObject({ replaces: Option.some('1'.repeat(40)), base: '1'.repeat(40) })
            expect(fake.buildInputs[1]!.workItem.body).toContain('use the built-in util.styleText instead of kleur')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps the wait out of the step budget but counts the revision', (context) =>
        Effect.gen(function* () {
            const { request } = dependencyFixture(context, dependencyConfig('approve', '    maxSteps: 1\n'))
            const fake = stations(specPublished(1), lockChanged)

            const result = yield* runAll(request, fake.stations, Option.some(replies('Not this library.')))

            expect(result).toMatchObject({ _tag: 'ended', end: 'budget-exhausted' })
            expect(fake.buildInputs).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each(['allow', 'deny'])('follows the build route without waiting under %s', (changes, context) =>
        Effect.gen(function* () {
            const { request, record } = dependencyFixture(context, dependencyConfig(changes))
            const fake = stations(specPublished(1), lockChanged)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(record().steps).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('does not wait for a build without changed key files', (context) =>
        Effect.gen(function* () {
            const { request } = dependencyFixture(context, dependencyConfig('approve'))
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
        }).pipe(Effect.provide(sandbox)),
    )
})

describe('review steps', () => {
    it.effect('sends review clusters to the feedback build', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const clusteredFindings = {
                ...reviewFindings,
                aggregation: { status: 'complete', clusters: [] },
                clusters: [
                    {
                        title: 'Off by one',
                        cause: 'the loop bound is wrong',
                        fix: 'use <',
                        specConflict: false,
                        severity: 'high',
                        findings: [reviewFinding],
                    },
                ],
            }
            const fake = stations(specPublished(1), buildThenFix, {
                review: (call) => (call === 1 ? clusteredFindings : reviewClean),
            })

            yield* runAll(request, fake.stations, none)

            expect(fake.buildInputs[1]?.workItem.body).toContain(
                'clusters:\n- [high] Off by one (1 finding(s))\n  cause: the loop bound is wrong\n  fix: use <\n    - [high bug] src/widget.ts:3: The total skips the last item.',
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('sends review findings to a feedback build on the current build', (context) =>
        Effect.gen(function* () {
            const { request, record } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, {
                review: (call) => (call === 1 ? reviewFindings : reviewClean),
            })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done', last: Option.some({ step: 'archive' }) })
            expect(fake.reviewInputs.map((input) => input.specDirectory)).toEqual([
                'openspec/changes/fix-widget',
                'openspec/changes/fix-widget',
            ])
            expect(fake.buildInputs.map((input) => [input.base, input.replaces])).toEqual([
                [SPEC_COMMIT(1), Option.none()],
                [BUILD_COMMIT, Option.some(BUILD_COMMIT)],
            ])
            expect(fake.buildInputs[1]).toMatchObject({
                fixed: Option.some({ directory: 'openspec/changes/fix-widget', editable: ['tasks.md'] }),
            })
            expect(fake.buildInputs[1]?.workItem.body).toContain('openspec/changes/fix-widget')
            expect(fake.buildInputs[1]?.workItem.body).toContain('Address this feedback on the current build:')
            expect(fake.buildInputs[1]?.workItem.body).toContain(
                '- [high bug] src/widget.ts:3: The total skips the last item.',
            )
            expect(fake.reviewInputs.map((input) => [input.base, input.head])).toEqual([
                [SPEC_COMMIT(1), BUILD_COMMIT],
                [SPEC_COMMIT(1), FIX_COMMIT],
            ])
            expect(fake.archiveInputs[0]).toMatchObject({ base: FIX_COMMIT })
            expect(fake.verifyInputs.map((input) => input.head)).toEqual([FIX_COMMIT])
            expect(record().steps.map((step: { step: string }) => step.step)).toEqual([
                'spec',
                'build',
                'review',
                'fix',
                'review',
                'verify',
                'archive',
            ])
            expect(record().feedback).toContain(`The code review of the build at ${BUILD_COMMIT} found these problems:`)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('sends failed scenarios to a repair build and reviews it before verifying again', (context) =>
        Effect.gen(function* () {
            const { request, base, record } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, {
                verify: (call) => (call === 1 ? verifyFailed : verifyPassed),
            })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done', last: Option.some({ step: 'archive' }) })
            const body = fake.buildInputs[1]?.workItem.body ?? ''
            expect(body).toContain(`The acceptance tests of the build at ${BUILD_COMMIT} failed these scenarios:`)
            expect(body).toContain('- sc:0badf00d')
            expect(body).toContain('expected Hello, Ada')
            expect(body).not.toContain('sc:600dcafe')
            expect(fake.buildInputs[1]).toMatchObject({ base: BUILD_COMMIT, replaces: Option.some(BUILD_COMMIT) })
            expect(fake.verifyInputs.map((input) => [input.base, input.head])).toEqual([
                [base, BUILD_COMMIT],
                [base, FIX_COMMIT],
            ])
            expect(
                record().steps.map((step: { step: string; namespace?: string }) => [step.step, step.namespace]),
            ).toEqual([
                ['spec', 'feature-spec-1'],
                ['build', 'feature-build-1'],
                ['review', 'feature-review-1'],
                ['verify', 'feature-verify'],
                ['repair', 'feature-repair-1'],
                ['review', 'feature-review-2'],
                ['verify', 'feature-verify'],
                ['archive', undefined],
            ])
            expect(fake.reviewInputs.map((input) => input.head)).toEqual([BUILD_COMMIT, FIX_COMMIT])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('sends conformance findings to a repair build and counts serious ones as failing', (context) =>
        Effect.gen(function* () {
            const { request, record } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, {
                verify: (call) =>
                    call === 1 ? { _tag: 'failed', items: [], orphans: [], conformance: CONFORMANCE } : verifyPassed,
            })

            yield* runAll(request, fake.stations, none)

            expect(fake.verifyInputs[0]?.conformance).toEqual(
                Option.some(expect.objectContaining({ directory: 'openspec/changes/fix-widget' })),
            )
            expect(fake.buildInputs[1]?.workItem.body).toContain(
                'A check of the code against the spec change found:\n\n- [high completeness] Show the name: The name is never shown.',
            )
            expect(record().steps[3]).toMatchObject({ step: 'verify', failing: 1 })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes the disputes of the latest build to verify', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const disputes = '- [sc:0badf00d] "it greets by name" the test reads stderr\n'
            const fake = stations(
                specPublished(1),
                (call) => (call === 1 ? buildPublished : { ...buildPublished, commit: FIX_COMMIT, disputes }),
                {
                    verify: (call) => (call === 1 ? verifyFailed : verifyPassed),
                },
            )

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.verifyInputs[0]?.disputes).toBeUndefined()
            expect(fake.verifyInputs[1]?.disputes).toBe(disputes)
            expect(fake.buildInputs[1]?.workItem.body ?? '').toContain('.loopfab-build/disputes.md')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps the disputes of a repair through a review fix', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const disputes = '- [sc:0badf00d] "it greets by name" the test reads stderr\n'
            const fake = stations(
                specPublished(1),
                (call) => (call === 2 ? { ...buildPublished, commit: FIX_COMMIT, disputes } : buildThenFix(call)),
                {
                    verify: (call) => (call === 1 ? verifyFailed : verifyPassed),
                    review: (call) => (call === 2 ? reviewFindings : reviewClean),
                },
            )

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs).toHaveLength(3)
            expect(fake.verifyInputs[1]?.disputes).toBe(disputes)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps the disputes of a repair when a paused verify step continues', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const disputes = '- [sc:0badf00d] "it greets by name" the test reads stderr\n'
            const fake = stations(
                specPublished(1),
                (call) => (call === 1 ? buildPublished : { ...buildPublished, commit: FIX_COMMIT, disputes }),
                {
                    verify: (call) => {
                        if (call === 1) {
                            return verifyFailed
                        }

                        return call === 2 ? { _tag: 'quota' } : verifyPassed
                    },
                },
            )

            yield* runAll(request, fake.stations, none)
            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.verifyInputs[2]?.disputes).toBe(disputes)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('does not pass disputes that an earlier verify step ruled on', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const disputes = '- [sc:0badf00d] "it greets by name" the test reads stderr\n'
            const fake = stations(
                specPublished(1),
                (call) => (call === 2 ? { ...buildPublished, commit: FIX_COMMIT, disputes } : buildThenFix(call)),
                {
                    verify: (call) => (call === 3 ? verifyPassed : verifyFailing(3 - call)),
                },
            )

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.verifyInputs.map((input) => input.disputes)).toEqual([undefined, disputes, undefined])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('clarifies the spec when verify finds a disputed scenario ambiguous', (context) =>
        Effect.gen(function* () {
            const { request, record } = workflowFixture(context)
            const disputed = {
                _tag: 'plan-disputed',
                disputes: [
                    {
                        id: 'sc:0badf00d',
                        ruling: 'spec-ambiguous',
                        reason: 'the scenario does not say where the greeting goes',
                        quote: 'it greets by name',
                        claim: 'the test reads stderr',
                    },
                ],
            }
            const fake = stations((call) => specPublished(call), buildThenFix, {
                verify: (call) => (call === 1 ? disputed : verifyPassed),
            })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            const feedback = Option.getOrThrow(fake.specInputs[1]!.feedback)
            expect(feedback).toContain('Builder quoted: "it greets by name"')
            expect(feedback).toContain('Reviewer: the scenario does not say where the greeting goes')
            expect(fake.buildInputs[1]).toMatchObject({
                base: SPEC_COMMIT(2),
                replaces: Option.some(BUILD_COMMIT),
            })
            expect(record().steps.map((step: StepRecord) => step.step)).toEqual([
                'spec',
                'build',
                'review',
                'verify',
                'clarify',
                'build',
                'review',
                'verify',
                'archive',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('ends stalled when a repair leaves as many failing scenarios', (context) =>
        Effect.gen(function* () {
            const { request, repository, record } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, { verify: verifyFailed, shouldMark: false })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({
                _tag: 'ended',
                end: 'stalled',
                note: 'verify step verify still fails 1 scenario(s) after 1 before the repair',
            })
            expect(record().steps.map((step: StepRecord) => [step.step, step.failing])).toEqual([
                ['spec', undefined],
                ['build', undefined],
                ['review', undefined],
                ['verify', 1],
                ['repair', undefined],
                ['review', undefined],
                ['verify', 1],
            ])
            expect(record().end).toBe('stalled')
            const shown = yield* showStatus(repository, Option.some('fix-widget'))
            expect(shown.filter((line) => line.includes('(verify)'))).toEqual([
                expect.stringContaining('failed; failing: 1'),
                expect.stringContaining('failed; failing: 1'),
            ])
            expect(shown).toContain('end: stalled')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps repairing while the failing count falls', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, {
                verify: (call) => (call === 3 ? verifyPassed : verifyFailing(3 - call)),
            })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.verifyInputs).toHaveLength(3)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('starts a new verify loop after a passed verify step', (context) =>
        Effect.gen(function* () {
            const { request, record, repository, git } = workflowFixture(context)
            write(repository, '.loopfab/config.yaml', VERIFY_FIRST)
            git('add', '.loopfab')
            git('commit', '-m', 'config')
            const fake = stations(specPublished(1), buildThenFix, {
                verify: (call) => (call === 1 ? verifyPassed : verifyFailed),
                review: (call) => (call === 1 ? reviewFindings : reviewClean),
            })

            const result = yield* runAll(request, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'stalled' })
            expect(record().steps.map((step: StepRecord) => step.step)).toEqual([
                'spec',
                'build',
                'verify',
                'review',
                'fix',
                'verify',
                'repair',
                'verify',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('shows the recorded verify step of a workflow run', (context) =>
        Effect.gen(function* () {
            const { request, repository, base } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, { shouldMark: false })
            const verify = recordingVerify(fake.stations.verify)

            yield* runAll(request, { ...fake.stations, verify }, none)

            const shown = yield* showStatus(repository, Option.some('fix-widget'))
            const start = shown.indexOf('step verify (feature-verify):')

            expect(shown.slice(start, start + 10)).toEqual([
                'step verify (feature-verify):',
                'run: fix-widget',
                'stage: verify',
                'status: finished',
                `base: ${base}`,
                `head: ${BUILD_COMMIT}`,
                'plan: 0 scenario(s), digest d',
                'rounds: 0',
                'outcome: passed',
                'history: git log refs/loopfab/runs/feature-verify/fix-widget',
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('prints the evidence packet of a workflow run', (context) =>
        Effect.gen(function* () {
            const { request, repository, base } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, { shouldMark: false })
            const verify = recordingVerify(fake.stations.verify, {
                plan: [
                    {
                        id: 'sc:aaaaaaaa',
                        capability: 'greet',
                        requirement: 'Greet by name',
                        scenario: 'Named greeting',
                        operation: 'added',
                        text: 'WHEN a name is given THEN it greets by name',
                    },
                ],
                rounds: [
                    {
                        head: BUILD_COMMIT,
                        outcome: 'passed',
                        items: [{ id: 'sc:aaaaaaaa', verdict: 'pass' }],
                        orphans: [],
                    },
                ],
            })

            yield* runAll(request, { ...fake.stations, verify }, none)

            const packet = yield* showEvidence(repository, 'fix-widget')
            expect(packet.join('\n')).not.toContain('script runs')

            expect(packet.slice(0, 7)).toEqual([
                '# Evidence for fix-widget',
                '',
                'workflow: feature',
                'status: finished',
                'end: done',
                `base: ${base}`,
                `build: loopfab/build/fix-widget ${ARCHIVE_COMMIT}`,
            ])
            expect(packet).toContain('outside commits: branch missing')
            const scenarios = packet.indexOf('## Scenarios')
            expect(packet.slice(scenarios, scenarios + 4)).toEqual([
                '## Scenarios',
                '',
                'outcome: passed',
                '[pass] greet / Greet by name / Named greeting (sc:aaaaaaaa)',
            ])
            expect(packet).toContain('## Review')
            expect(packet.slice(packet.indexOf('## Loop'))).toEqual(
                expect.arrayContaining([
                    expect.stringMatching(/^1\. spec \(spec\) published/u),
                    'builds: 1 (0 after feedback)',
                    'verify runs: 1 (0 failed)',
                    'review runs: 1 (0 with findings)',
                    'approvals: 0 approved, 0 rejected',
                    'branch conflicts: 0',
                ]),
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('counts a build step that ended in a branch conflict', (context) =>
        Effect.gen(function* () {
            const { request, repository } = workflowFixture(context)
            const fake = stations(specPublished(1), { ...checkFailed, _tag: 'branch-conflict' }, { shouldMark: false })

            yield* runAll(request, fake.stations, none)

            const packet = yield* showEvidence(repository, 'fix-widget')

            expect(packet).toContain('branch conflicts: 1')
            expect(packet.some((line) => line.startsWith('outside commits:'))).toBe(false)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('counts commits made on the build branch outside loopfab', (context) =>
        Effect.gen(function* () {
            const { repository, base, git } = workflowFixture(context)
            const commitOn = (parent: string, message: string) =>
                git('commit-tree', `${parent}:`, '-p', parent, '-m', message).trim()
            const branch = 'loopfab/build/fix-widget'

            expect(yield* outsideCommits(repository, branch, base)).toBe('outside commits: branch missing')

            git('branch', branch, base)

            expect(yield* outsideCommits(repository, branch, base)).toBe('outside commits: 0')

            const recorded = commitOn(base, 'recorded')
            git('update-ref', `refs/heads/${branch}`, commitOn(recorded, 'by hand'))

            expect(yield* outsideCommits(repository, branch, recorded)).toBe('outside commits: 1')

            git('update-ref', `refs/heads/${branch}`, commitOn(base, 'rewritten'))

            expect(yield* outsideCommits(repository, branch, recorded)).toBe('outside commits: branch rewritten')
        }),
    )

    it.effect('refuses an evidence packet for an unknown run', (context) =>
        Effect.gen(function* () {
            const { repository } = workflowFixture(context)

            const failure = yield* showEvidence(repository, 'missing').pipe(Effect.flip)

            expect(failure).toMatchObject({ _tag: 'UnknownRun', id: 'missing' })
        }),
    )

    it.effect('passes the tests of a passed verify step to the archive step', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, { shouldMark: false })
            const verify = recordingVerify(fake.stations.verify, {
                published: 't'.repeat(40),
                tests: { candidate: 'c'.repeat(40), files: [TEST_FILE] },
                retired: [RETIRED_FILE],
            })

            yield* runAll(request, { ...fake.stations, verify }, none)

            expect(fake.archiveInputs.map((input) => input.tests)).toEqual([
                Option.some({
                    commit: 't'.repeat(40),
                    files: [TEST_FILE],
                    retired: [RETIRED_FILE],
                    message: 'loopfab acceptance tests for fix-widget',
                }),
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('passes no tests when the latest verify step did not pass', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, { shouldMark: false })
            const verify = recordingVerify(fake.stations.verify, {
                published: 't'.repeat(40),
                tests: { candidate: 'c'.repeat(40), files: [TEST_FILE] },
            })
            yield* runAll(
                request,
                {
                    ...fake.stations,
                    verify: (input) =>
                        verify(input).pipe(Effect.as({ _tag: 'inconclusive', items: [], orphans: [] } as never)),
                },
                none,
            )

            expect(fake.archiveInputs.map((input) => input.tests)).toEqual([Option.none()])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('uses the configured commit message templates', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context)
            write(
                fixture.repository,
                '.loopfab/config.yaml',
                [
                    'version: 1',
                    'commits:',
                    '  spec: "docs(openspec): propose {id}"',
                    '  build: "chore(loopfab): build {id}"',
                    '  tests: "test(loopfab): acceptance tests for {id}"',
                    '  archive: "docs(openspec): archive {id}"',
                    '',
                ].join('\n'),
            )
            fixture.git('add', '.loopfab')
            fixture.git('commit', '-m', 'config')
            const fake = stations(specPublished(1), buildPublished)

            yield* runAll(fixture.request, fake.stations, none)

            expect(fake.specInputs[0]?.message).toBe('docs(openspec): propose fix-widget')
            expect(fake.buildInputs[0]?.message).toBe('chore(loopfab): build fix-widget')
            expect(fake.verifyInputs[0]?.message).toBe('test(loopfab): acceptance tests for fix-widget')
            expect(fake.archiveInputs[0]?.message).toBe('docs(openspec): archive fix-widget')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('ends budget-exhausted when the repair step reaches its run limit', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildThenFix, { verify: (call) => verifyFailing(4 - call) })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'budget-exhausted',
                note: 'step repair already ran 2 time(s)',
            })
            expect(fake.buildInputs).toHaveLength(3)
            expect(fake.verifyInputs).toHaveLength(3)
            expect(fake.reviewInputs).toHaveLength(3)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops when verify is blocked', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished, {
                verify: { _tag: 'blocked', items: [], orphans: [], detail: 'the tests wrote no JUnit file' },
            })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                last: Option.some({ step: 'verify' }),
            })
            expect(fake.reviewInputs).toHaveLength(1)
            expect(fake.archiveInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a verify workflow without an acceptance command before any step', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* refusalOf({ ...request, acceptance: Option.none() }, fake)).toContain(
                'verify.acceptance.command',
            )
            expect(fake.specInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('reviews the fix workflow from the workflow base', (context) =>
        Effect.gen(function* () {
            const { request, base } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildThenFix, {
                review: (call) => (call === 1 ? reviewFindings : { _tag: 'incomplete' }),
            })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.reviewInputs.map((input) => [input.base, input.head])).toEqual([
                [base, BUILD_COMMIT],
                [base, FIX_COMMIT],
            ])
            expect(fake.buildInputs[1]).toMatchObject({
                base: BUILD_COMMIT,
                replaces: Option.some(BUILD_COMMIT),
                fixed: Option.none(),
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('counts reviews against the step budget', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildThenFix, { review: reviewFindings })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'budget-exhausted',
                note: 'next step: repair',
            })
            expect(fake.buildInputs).toHaveLength(5)
            expect(fake.reviewInputs).toHaveLength(5)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('pauses a review on quota and continues it on rerun', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildPublished, {
                review: (call) => (call === 1 ? { _tag: 'quota' } : reviewClean),
            })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'paused',
                last: { stage: 'review' },
            })
            expect(yield* runAll(request, fake.stations, none)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs).toHaveLength(1)
            expect(fake.reviewInputs).toHaveLength(2)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('fails the step when the review plan is refused', (context) =>
        Effect.gen(function* () {
            const { request } = workflowFixture(context, 'fix')
            const fake = stations(specPublished(1), buildPublished, {
                review: () => new ReviewRefused({ reason: 'rule broken.md has no paths' }),
            })

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'failed',
                step: 'review',
                failure: { phase: 'input', operation: 'plan-review', detail: 'rule broken.md has no paths' },
            })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        { $name: 'a review', yaml: '      a: { stage: review }\n', note: 'step a has no published build to review' },
        {
            $name: 'a feedback build',
            yaml: '      a: { stage: build, feedback: true }\n',
            note: 'step a has no published build and feedback',
        },
    ])('stops $name with nothing built', ({ yaml, note }, context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context, 'lone')
            customWorkflow(
                fixture,
                `  lone:\n    start: s\n    steps:\n      s: { stage: spec, on: { published: a } }\n${yaml}`,
            )
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(fixture.request, fake.stations, none)).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                note,
            })
            expect(fake.buildInputs).toHaveLength(0)
            expect(fake.reviewInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it('describes a review step and its exit code', () => {
        const run = {
            step: 'review',
            stage: 'review',
            outcome: { _tag: 'findings', findings: [reviewFinding], groups: [{}] },
        } as unknown as Parameters<typeof describeStepRun>[0]

        expect(describeStepRun(run)).toBe('step review (review): 1 finding(s), 1 group(s)')
    })
})

describe('workflows that extend a built-in', () => {
    it.effect('pauses at a gate added to feature and then takes the built-in routes', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context)
            write(
                fixture.repository,
                '.loopfab/config.yaml',
                'version: 1\nworkflows:\n  feature:\n    extends: feature\n    steps:\n' +
                    '      spec: { on: { published: approve } }\n' +
                    '      approve: { gate: approval, on: { approved: build, rejected: revise } }\n',
            )
            fixture.git('add', '.loopfab')
            fixture.git('commit', '-m', 'config')
            const { request, record } = fixture
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations, none)).toMatchObject({
                _tag: 'awaiting-approval',
                step: 'approve',
            })
            expect(fake.buildInputs).toHaveLength(0)

            const result = yield* runAll({ ...request, answers: Option.some('yes\n') }, fake.stations, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(record().steps.map((step: { step: string }) => step.step)).toEqual([
                'spec',
                'approve',
                'build',
                'review',
                'verify',
                'archive',
            ])
            expect(fake.buildInputs[0]!.base).toBe(SPEC_COMMIT(1))
        }).pipe(Effect.provide(sandbox)),
    )
})

const turnArguments = (input: Pick<BuildInput, 'bindAgent'>) =>
    Effect.gen(function* () {
        const seen: string[] = []
        const vm = yield* makeSandboxFake().service.create({ label: 'agent', image: 'i:latest', allowUnpinned: true })

        const open: Vm['execStreamWithStdin'] = (command) => {
            seen.push(...(command.args ?? []))

            return vm.execStreamWithStdin(command)
        }

        yield* Agent.pipe(
            Effect.flatMap((agent) => agent.run('go')),
            Effect.exit,
            Effect.provide(input.bindAgent({ ...vm, execStreamWithStdin: open })),
        )

        return seen.filter((argument) => /^(model|developer_instructions)=/.test(argument))
    }).pipe(Effect.scoped, Effect.orDie)

const commitConfig = (fixture: ReturnType<typeof workflowFixture>) => {
    fixture.git('add', '.loopfab')
    fixture.git('commit', '-m', 'config')
}

describe('stage agents in a workflow', () => {
    it.effect('runs each step with the model and instructions of its stage', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context, 'fix')
            write(
                fixture.repository,
                '.loopfab/config.yaml',
                'version: 1\nagent: { model: model-a }\nreview: { agent: { model: model-b } }\n',
            )
            write(fixture.repository, '.loopfab/stages/build.md', 'Build rules.\n')
            commitConfig(fixture)
            const fake = stations(specPublished(1), buildPublished, {
                review: (call) => (call === 1 ? reviewFindings : reviewClean),
            })
            yield* runAll({ ...fixture.request, model: Option.none() }, fake.stations, none)

            expect(fake.buildInputs).toHaveLength(2)

            for (const input of fake.buildInputs) {
                expect(yield* turnArguments(input)).toEqual([
                    'model="model-a"',
                    String.raw`developer_instructions="Build rules.\n"`,
                ])
            }

            expect(yield* turnArguments(fake.reviewInputs[0]!)).toEqual(['model="model-b"'])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('mounts the skills of each stage and removes them after the run', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context, 'fix')
            write(fixture.repository, '.loopfab/skills/testing/SKILL.md', skillText('testing'))
            write(fixture.repository, '.loopfab/skills/@review/threats/SKILL.md', skillText('threats'))
            commitConfig(fixture)
            const seen: { guest: string; host: string; skills: string[] }[] = []

            const look = ({ agentMounts = [] }: Pick<BuildInput, 'agentMounts'>) => {
                for (const { guest, host } of agentMounts) {
                    seen.push({ guest, host, skills: readdirSync(host) })
                }
            }

            const fake = stations(specPublished(1), buildPublished)
            yield* runAll(
                fixture.request,
                {
                    ...fake.stations,
                    build: (input) => Effect.suspend(() => (look(input), fake.stations.build(input))),
                    review: (input) => Effect.suspend(() => (look(input), fake.stations.review(input))),
                },
                none,
            )

            expect(seen.map(({ guest, skills }) => [guest, new Set(skills)])).toEqual([
                ['/etc/codex/skills', new Set(['testing'])],
                ['/etc/codex/skills', new Set(['testing', 'threats'])],
            ])
            expect(seen.filter(({ host }) => existsSync(host))).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a bad skill of a stage before any stage runs', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context)
            write(fixture.repository, '.loopfab/skills/@deploy/release/SKILL.md', 'x')
            commitConfig(fixture)
            const fake = stations(specPublished(1), buildPublished)

            const refused = yield* Effect.flip(runAll(fixture.request, fake.stations, none))

            expect(refused).toMatchObject({ _tag: 'Refused' })
            expect(fake.specInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a bad instruction file before any stage runs', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context)
            write(fixture.repository, '.loopfab/stages/reveiw.md', 'Review rules.\n')
            commitConfig(fixture)
            const fake = stations(specPublished(1), buildPublished)

            const refused = yield* Effect.flip(runAll(fixture.request, fake.stations, none))

            expect(refused).toMatchObject({ _tag: 'Refused' })
            expect(fake.specInputs).toHaveLength(0)
        }).pipe(Effect.provide(sandbox)),
    )
})

const CAREFUL =
    'version: 1\nworkflows:\n  careful:\n    start: build\n    steps:\n' +
    '      build: { stage: build, on: { published: approve } }\n' +
    '      approve: { gate: approval, when: { paths: [migrations/] }, on: { approved: done, rejected: fix } }\n' +
    '      fix: { stage: build, feedback: true, on: { published: approve } }\n'

function carefulFixture(context: Parameters<typeof repositoryFixture>[0]) {
    const fixture = workflowFixture(context, 'careful')
    write(fixture.repository, '.loopfab/config.yaml', CAREFUL)
    write(fixture.repository, 'migrations/001.sql', 'create table widgets (id integer primary key, name text);\n')
    fixture.git('add', '.loopfab', 'migrations')
    fixture.git('commit', '-m', 'config')

    const commitOn = (parent: string, change: () => void) => {
        fixture.git('checkout', '--quiet', '--detach', parent)
        change()
        fixture.git('add', '--all', '--', '.', ':!issues')
        fixture.git('commit', '-m', 'build')
        const commit = fixture.git('rev-parse', 'HEAD')
        fixture.git('checkout', '--quiet', 'main')

        return commit
    }

    return { ...fixture, commitOn }
}

const builds =
    (...commits: string[]) =>
    (call: number) => ({ ...buildPublished, commit: commits[call - 1] })

describe('gates with paths', () => {
    it.effect('waits for a matching change, names it and continues once approved', (context) =>
        Effect.gen(function* () {
            const { request, repository, record, commitOn } = carefulFixture(context)
            const commit = commitOn('main', () => write(repository, 'migrations/002.sql', 'select 1;\n'))
            const fake = stations(specPublished(1), builds(commit), { shouldMark: false })
            const events: RunEvent[] = []

            expect(
                yield* runAll(request, fake.stations).pipe(
                    Effect.provideService(EventReporter, (_, event) => Effect.sync(() => void events.push(event))),
                ),
            ).toMatchObject({ _tag: 'awaiting-approval', step: 'approve', commit })
            expect(JSON.stringify(events.filter((event) => event.type === 'question.asked'))).toContain(
                'Matching files: migrations/002.sql.',
            )

            const line = `approve (approval) waiting for approval of loopfab/build/fix-widget at ${commit}; matching files: migrations/002.sql`
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toContain(`step 2: ${line}`)
            expect(yield* showEvidence(repository, 'fix-widget')).toContain(`2. ${line}`)

            expect(yield* runAll({ ...request, answers: Option.some('yes') }, fake.stations)).toMatchObject({
                _tag: 'ended',
                end: 'done',
            })
            expect(record().steps[1]).toMatchObject({ outcome: 'approved', matching: ['migrations/002.sql'] })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('skips the gate when no changed file matches', (context) =>
        Effect.gen(function* () {
            const { request, repository, record, commitOn } = carefulFixture(context)
            const commit = commitOn('main', () => write(repository, 'src/app.ts', 'export {}\n'))
            const fake = stations(specPublished(1), builds(commit), { shouldMark: false })

            expect(yield* runAll(request, fake.stations)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(record().steps[1]).toEqual({
                step: 'approve',
                stage: 'approval',
                outcome: 'skipped',
                branch: 'loopfab/build/fix-widget',
                commit,
            })
            const line = `approve (approval) skipped loopfab/build/fix-widget at ${commit}`
            expect(yield* showStatus(repository, Option.some('fix-widget'))).toContain(`step 2: ${line}`)
            expect(yield* showEvidence(repository, 'fix-widget')).toContain(`2. ${line}`)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        ['deleted', (git: (...args: string[]) => string) => git('rm', '--quiet', 'migrations/001.sql')],
        ['moved out', (git: (...args: string[]) => string) => git('mv', 'migrations/001.sql', 'old.sql')],
    ] as const)('waits when a matching file is %s', ([, change], context) =>
        Effect.gen(function* () {
            const { request, git, record, commitOn } = carefulFixture(context)
            const fake = stations(specPublished(1), builds(commitOn('main', () => void change(git))))

            expect(yield* runAll(request, fake.stations)).toMatchObject({ _tag: 'awaiting-approval' })
            expect(record().steps[1]).toMatchObject({ matching: ['migrations/001.sql'] })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('waits again for a change that an earlier build made', (context) =>
        Effect.gen(function* () {
            const { request, repository, record, commitOn } = carefulFixture(context)
            const first = commitOn('main', () => write(repository, 'migrations/002.sql', 'select 1;\n'))
            const second = commitOn(first, () => write(repository, 'src/app.ts', 'export {}\n'))
            const fake = stations(specPublished(1), builds(first, second))

            yield* runAll(request, fake.stations)
            expect(yield* runAll({ ...request, answers: Option.some('Add a test.') }, fake.stations)).toMatchObject({
                _tag: 'awaiting-approval',
                commit: second,
            })
            expect(record().steps.at(-1)).toMatchObject({ step: 'approve', matching: ['migrations/002.sql'] })
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('fails without recording the gate when the change cannot be read', (context) =>
        Effect.gen(function* () {
            const { request, record } = carefulFixture(context)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations)).toMatchObject({
                _tag: 'failed',
                step: 'approve',
                failure: { operation: 'list-changed-files' },
            })
            expect(record().steps).toHaveLength(1)
        }).pipe(Effect.provide(sandbox)),
    )
})

const scriptFailed = (check: object, command = 'pnpm audit') => ({ _tag: 'failed', command, check })
const auditFailed = scriptFailed({ _tag: 'exited', exitCode: 1, stdout: 'lodash: high', stderr: 'found 1' })

const AUDITED = (audit: string, maxSteps = 10) =>
    `  audited:\n    start: build\n    maxSteps: ${maxSteps}\n    steps:\n` +
    '      build: { stage: build, on: { published: audit } }\n' +
    `      audit: { script: pnpm audit, ${audit} }\n` +
    '      repair: { stage: build, feedback: true, on: { published: audit } }\n' +
    '      verify: { stage: verify, on: { passed: done } }\n'

function auditedFixture(context: Parameters<typeof repositoryFixture>[0], audit: string, maxSteps?: number) {
    const fixture = workflowFixture(context, 'audited')
    customWorkflow(fixture, AUDITED(audit, maxSteps))

    return fixture
}

const ROUTED = 'on: { passed: verify, failed: repair }'

describe('script steps', () => {
    it.effect('runs the script on the latest build and routes passed', (context) =>
        Effect.gen(function* () {
            const { request, repository, record } = auditedFixture(context, ROUTED)
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(request, fake.stations)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.scriptInputs).toMatchObject([
                { repository, commit: BUILD_COMMIT, command: 'pnpm audit', timeoutMs: 600_000, allow: [] },
            ])
            expect(fake.scriptInputs[0]!.image).toBe(fake.buildInputs[0]!.checkImage)
            expect(fake.verifyInputs[0]!.head).toBe(BUILD_COMMIT)
            expect(record().steps[1]).toEqual({ step: 'audit', stage: 'script', outcome: 'passed' })
            expect(record()).not.toHaveProperty('feedback')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('uses the settings of the step, and --check-image when it sets no image', (context) =>
        Effect.gen(function* () {
            const own = `other@sha256:${'1'.repeat(64)}`
            const check = `check@sha256:${'2'.repeat(64)}`
            const keys = 'timeoutSeconds: 5, cpus: 2, memoryMib: 512, allow: ["registry.npmjs.org:443"]'
            const first = auditedFixture(context, `image: "${own}", ${keys}, ${ROUTED}`)
            const second = auditedFixture(context, ROUTED)
            const fake = stations(specPublished(1), buildPublished)
            yield* runAll({ ...first.request, checkImage: Option.some(check) }, fake.stations)
            yield* runAll({ ...second.request, checkImage: Option.some(check) }, fake.stations)

            expect(fake.scriptInputs).toMatchObject([
                {
                    image: own,
                    timeoutMs: 5000,
                    resources: { cpus: 2, memoryMib: 512 },
                    allow: [{ host: 'registry.npmjs.org', port: 443 }],
                },
                { image: check },
            ])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('sends a failure to the feedback build and keeps it when the script passes', (context) =>
        Effect.gen(function* () {
            const { request, repository, record } = auditedFixture(context, ROUTED)
            const fake = stations(specPublished(1), buildThenFix, {
                script: (call) => (call === 1 ? auditFailed : { _tag: 'passed' }),
            })

            expect(yield* runAll(request, fake.stations)).toMatchObject({ _tag: 'ended', end: 'done' })
            const prompt = fake.buildInputs[1]!.workItem.body

            for (const part of ['script step audit', 'exited 1', 'pnpm audit', 'lodash: high', 'found 1']) {
                expect(prompt).toContain(part)
            }

            expect(fake.scriptInputs.map(({ commit }) => commit)).toEqual([BUILD_COMMIT, FIX_COMMIT])
            expect(record().feedback).toContain('script step audit')
            expect(record().steps[1]).toEqual({ step: 'audit', stage: 'script', outcome: 'failed', exitCode: 1 })
            expect(yield* showStatus(repository, Option.some('fix-widget'), Option.some('workflow'))).toContain(
                'step 2: audit (script) failed; exit code: 1',
            )
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        [
            'a timeout',
            scriptFailed({ _tag: 'timed-out', timeoutMs: 600_000, stdout: 'waiting', stderr: '' }),
            ['timed out after 600000 ms', 'waiting'],
        ],
        [
            'a failed fetch',
            scriptFailed({ _tag: 'exited', exitCode: 7, stdout: '', stderr: 'no registry' }, 'pnpm fetch'),
            ['exited 7', 'pnpm fetch', 'no registry'],
        ],
    ] as const)('describes %s to the build', ([, failed, parts], context) =>
        Effect.gen(function* () {
            const { request } = auditedFixture(context, ROUTED)
            const fake = stations(specPublished(1), buildThenFix, {
                script: (call) => (call === 1 ? failed : { _tag: 'passed' }),
            })
            yield* runAll(request, fake.stations)

            for (const part of parts) {
                expect(fake.buildInputs[1]!.workItem.body).toContain(part)
            }
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops at an unrouted failure and shows its output', (context) =>
        Effect.gen(function* () {
            const { request, repository } = auditedFixture(context, 'on: { passed: verify }')
            const failed = scriptFailed({ _tag: 'timed-out', timeoutMs: 1000, stdout: 'waiting', stderr: '' })
            const fake = stations(specPublished(1), buildPublished, { script: failed })
            const result = yield* runAll(request, fake.stations)

            expect(result).toMatchObject({ _tag: 'ended', end: 'stop', last: Option.some({ step: 'audit' }) })
            expect(workflowExitCode(result)).toBe(4)
            expect(yield* showStatus(repository, Option.some('fix-widget'), Option.some('workflow'))).toContain(
                'step 2: audit (script) failed; timed out',
            )
            const outcome = failed as ScriptOutcome
            expect(describeStepRun({ step: 'audit', stage: 'script', outcome })).toBe(
                'step audit (script): failed: timed out after 1000 ms: pnpm audit',
            )
            expect(failedOutputLines(outcome)).toEqual(['  waiting'])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        ['maxRuns', `maxRuns: 2, ${ROUTED}`, 10, 'step audit already ran 2 time(s)', 2],
        ['maxSteps, which counts scripts', ROUTED, 2, 'next step: repair', 1],
        ['maxSteps before a script', ROUTED, 3, 'next step: audit', 1],
    ] as const)('ends budget-exhausted by %s', ([, audit, maxSteps, note, runs], context) =>
        Effect.gen(function* () {
            const { request } = auditedFixture(context, audit, maxSteps)
            const fake = stations(specPublished(1), buildThenFix, { script: auditFailed })
            const result = yield* runAll(request, fake.stations)

            expect(result).toMatchObject({ _tag: 'ended', end: 'budget-exhausted', note })
            expect(workflowExitCode(result)).toBe(4)
            expect(fake.scriptInputs).toHaveLength(runs)
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('stops when nothing was built', (context) =>
        Effect.gen(function* () {
            const fixture = workflowFixture(context, 'early')
            customWorkflow(
                fixture,
                '  early:\n    start: spec\n    steps:\n      spec: { stage: spec, on: { published: audit } }\n      audit: { script: pnpm audit }\n',
            )
            const fake = stations(specPublished(1), buildPublished)

            expect(yield* runAll(fixture.request, fake.stations)).toMatchObject({
                _tag: 'ended',
                end: 'stop',
                note: 'step audit has no published build to run on',
            })
            expect(fake.scriptInputs).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('runs the step again after a station failure', (context) =>
        Effect.gen(function* () {
            const { request, record } = auditedFixture(context, ROUTED)
            const failure = new StageFailure({ phase: 'check', operation: 'create-vm' })
            const fake = stations(specPublished(1), buildPublished, {
                script: (call) => (call === 1 ? failure : { _tag: 'passed' }),
            })
            const failed = yield* runAll(request, fake.stations)

            expect(failed).toMatchObject({ _tag: 'failed', step: 'audit' })
            expect(workflowExitCode(failed)).toBe(1)
            expect(yield* runAll(request, fake.stations)).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(fake.buildInputs).toHaveLength(1)
            expect(record().steps.map(({ step }: StepRecord) => step)).toEqual(['build', 'audit', 'verify'])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('counts script runs in the evidence packet', (context) =>
        Effect.gen(function* () {
            const { request, repository } = auditedFixture(context, 'on: { passed: done, failed: repair }')
            const fake = stations(specPublished(1), buildThenFix, {
                script: (call) => (call === 1 ? auditFailed : { _tag: 'passed' }),
            })
            yield* runAll(request, fake.stations)
            const packet = yield* showEvidence(repository, 'fix-widget')

            expect(packet).toContain('script runs: 2 (1 failed)')
            expect(packet).toContain('2. audit (script) failed; exit code: 1')
        }).pipe(Effect.provide(sandbox)),
    )
})

const realBuilds = (repository: string) => {
    const run = (args: readonly string[], input?: string) =>
        execFileSync('git', args, { cwd: repository, encoding: 'utf8', ...(input !== undefined && { input }) }).trim()

    const commitOn = (parent: string, name: string) => {
        const blob = run(['hash-object', '-w', '--stdin'], `${name}\n`)
        const tree = run(['mktree'], `${run(['ls-tree', parent])}\n100644 blob ${blob}\t${name}.txt\n`)

        return run(['commit-tree', tree, '-p', parent, '-m', name])
    }

    const bundleOf = (base: string, commit: string) => {
        const path = join(repository, '.git', 'candidate.bundle')
        run(['update-ref', CANDIDATE_REF, commit])
        run(['bundle', 'create', '--quiet', path, CANDIDATE_REF, `^${base}`])
        run(['update-ref', '-d', CANDIDATE_REF])

        return readFileSync(path)
    }

    let builds = 0

    const build: Build = (input) => {
        builds += 1
        const candidate = commitOn(input.base, `build-${builds}`)
        const bytes = bundleOf(input.base, candidate)
        const fake = makeSandboxFake({
            scripts: [
                {
                    argv: ['git'],
                    reply: ({ args = [] }) => ({ stdout: args.includes('log') ? input.base : candidate }),
                },
                { argv: ['rm'], reply: {} },
                { argv: ['true'], reply: {} },
                { argv: ['sh'], reply: {} },
            ],
        })
        const vms = Layer.succeed(Sandbox, {
            ...fake.service,
            create: (spec) =>
                fake.service.create(spec).pipe(
                    Effect.map((vm) => ({
                        ...vm,
                        listDirectory: (path) =>
                            path === '/tmp/loopfab'
                                ? Effect.succeed([{ name: 'candidate.bundle', size: bytes.length, kind: 'file' }])
                                : vm.listDirectory(path),
                        readFile: (path) =>
                            path === '/tmp/loopfab/candidate.bundle' ? Stream.make(bytes) : vm.readFile(path),
                    })),
                ),
        })

        return runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.void) }).pipe(Effect.provide(vms))
    }

    return { build, commitOn }
}

describe('workflows with the real build station', () => {
    it.effect('publishes the build that follows a clarified spec', (context) =>
        Effect.gen(function* () {
            const { request, repository, base, git, record } = workflowFixture(context)
            const real = realBuilds(repository)
            yield* TestClock.setTime(Date.UTC(2026, 0, 1))
            const specs = [real.commitOn(base, 'spec-1'), real.commitOn(base, 'spec-2')]
            const fake = stations((call) => ({ ...specPublished(call), commit: specs[call - 1] }), buildPublished, {
                verify: (call) =>
                    call === 1
                        ? {
                              _tag: 'plan-disputed',
                              disputes: [{ id: 'sc:0badf00d', ruling: 'spec-ambiguous', reason: 'unclear' }],
                          }
                        : verifyPassed,
            })

            const result = yield* runAll(request, { ...fake.stations, build: real.build }, none)

            expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
            expect(
                record()
                    .steps.filter((step: StepRecord) => step.stage === 'build')
                    .map((step: StepRecord) => step.outcome),
            ).toEqual(['published', 'published'])
            expect(git('rev-parse', 'loopfab/build/fix-widget^@')).toBe(specs[1])
            expect(git('show', 'loopfab/build/fix-widget:build-2.txt')).toBe('build-2')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('does not replace a build branch that the workflow did not publish', (context) =>
        Effect.gen(function* () {
            const { request, repository, base, git } = workflowFixture(context)
            const real = realBuilds(repository)
            yield* TestClock.setTime(Date.UTC(2026, 0, 1))
            const outside = real.commitOn(base, 'outside')
            const spec = real.commitOn(base, 'spec-1')
            const fake = stations(() => {
                git('branch', 'loopfab/build/fix-widget', outside)

                return { ...specPublished(1), commit: spec }
            }, buildPublished)

            const result = yield* runAll(request, { ...fake.stations, build: real.build }, none)

            expect(result).toMatchObject({ last: Option.some({ outcome: { _tag: 'branch-conflict' } }) })
            expect(git('rev-parse', 'loopfab/build/fix-widget')).toBe(outside)
        }).pipe(Effect.provide(sandbox)),
    )
})
