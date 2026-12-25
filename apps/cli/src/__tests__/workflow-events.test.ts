import { expect, it } from '@effect/vitest'
import { runBuild } from '@loopfab/build'
import { EventReporter, Quota } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Option } from 'effect'

import { runWorkflow } from '../workflow-run.ts'
import type { WorkflowStations } from '../workflow-run.ts'

import { repositoryFixture } from './fixture.ts'

const sandbox = makeSandboxFake().layer
const question = { question: 'Which widget?', options: ['left', 'right'] }

it.effect('reports workflow pauses, resumes, and archive boundaries', (context) =>
    Effect.gen(function* () {
        const { request: agent, git } = repositoryFixture(context)
        const request = {
            ...agent,
            workflow: 'feature',
            acceptance: Option.some('node --test'),
            answers: Option.none<string>(),
        }
        const specBranch = 'loopfab/spec/fix-widget'
        const buildBranch = 'loopfab/build/fix-widget'
        const received: Option.Option<string>[] = []
        const stations: WorkflowStations = {
            spec: (input) => {
                received.push(input.answers)

                return Effect.succeed({
                    id: input.workItem.id,
                    base: input.base,
                    checks: [],
                    reviews: [],
                    finalReview: false,
                    reviewCandidate: undefined,
                    reviewStages: [],
                    ...(Option.isNone(input.answers)
                        ? { _tag: 'questions' as const, questions: [question] }
                        : { _tag: 'published' as const, branch: specBranch, commit: input.base }),
                })
            },
            build: (input) =>
                Effect.succeed({
                    _tag: 'published',
                    dependencyFiles: [],
                    id: input.workItem.id,
                    base: input.base,
                    checks: [],
                    candidates: [],
                    branch: buildBranch,
                    commit: input.base,
                    check: {
                        _tag: 'exited',
                        exitCode: 0,
                        stdout: '',
                        stderr: '',
                        stdoutTruncated: false,
                        stderrTruncated: false,
                    },
                }),
            review: (input) =>
                Effect.succeed({
                    _tag: 'clean',
                    base: input.base,
                    head: input.head,
                    grouping: 'none',
                    groups: [],
                    findings: [],
                    incompleteGroups: [],
                    unanchored: 0,
                    outOfScope: 0,
                    dropped: [],
                    rejectedDrops: 0,
                }),
            script: () => Effect.die('unexpected script'),
            archive: (input) =>
                Effect.succeed({ _tag: 'archived', branch: buildBranch, commit: input.base, tests: 0, removed: 0 }),
            verify: (input) =>
                Effect.succeed({
                    _tag: 'passed',
                    id: input.id,
                    base: input.base,
                    head: input.head,
                    items: [],
                    orphans: [],
                }),
        }
        const argv = ['loopfab', 'run', 'feature', '--json', '--check=node --test', '--', request.issue]
        const run = (answers: Option.Option<string>) =>
            runWorkflow<never>({ ...request, answers }, stations, Option.none(), argv).pipe(
                Effect.map(({ result }) => result),
            )
        const events: { source: EventSource; event: RunEvent }[] = []
        const observe = Effect.provideService(EventReporter, (source, event) =>
            Effect.sync(() => {
                events.push({ source, event })

                if (event.type === 'run.state.saved') {
                    expect(git('rev-parse', event.data.ref)).toBe(event.data.revision)
                }
            }),
        )
        expect(yield* run(Option.none()).pipe(observe)).toMatchObject({
            _tag: 'paused',
            last: { stage: 'spec', outcome: { _tag: 'questions' } },
        })
        const result = yield* run(Option.some('left')).pipe(observe)

        expect(result).toMatchObject({ _tag: 'ended', end: 'done' })
        expect(events).toContainEqual({
            source: { workItem: 'fix-widget', stage: 'spec', step: 'spec' },
            event: {
                type: 'question.asked',
                data: expect.objectContaining({
                    questions: [{ ...question, number: 1 }],
                    rerunArgs: argv,
                }),
            },
        })
        const milestones = events.filter(({ event }) => event.type === 'stage.started' || event.type === 'stage.ended')
        expect(milestones.map(({ source, event }) => [source.stage, event.type])).toEqual(
            ['spec', 'spec', 'build', 'review', 'verify', 'archive'].flatMap((stage) => [
                [stage, 'stage.started'],
                [stage, 'stage.ended'],
            ]),
        )
        expect(events.filter(({ event }) => event.type === 'run.state.saved')).toContainEqual({
            source: { workItem: 'fix-widget', stage: 'workflow', step: 'spec' },
            event: {
                type: 'run.state.saved',
                data: expect.objectContaining({ ref: 'refs/loopfab/runs/workflow/fix-widget', status: 'paused' }),
            },
        })
        expect(events).toContainEqual({
            source: { workItem: 'fix-widget', stage: 'workflow', step: 'archive' },
            event: { type: 'run.state.saved', data: expect.objectContaining({ status: 'finished' }) },
        })
        const paused = events.findIndex(
            ({ source, event }) =>
                source.stage === 'workflow' && event.type === 'run.state.saved' && event.data.status === 'paused',
        )
        expect(events.findIndex(({ event }) => event.type === 'question.asked')).toBeGreaterThan(paused)
        expect(received).toEqual([Option.none(), Option.some('left')])
    }).pipe(Effect.provide(sandbox)),
)

it.effect('reports the real step record saved by the build station', (context) =>
    Effect.gen(function* () {
        const { request, git } = repositoryFixture(context)
        const saves: { source: EventSource; event: RunEvent }[] = []
        const result = yield* runWorkflow<never>(
            { ...request, workflow: 'fix', acceptance: Option.none(), answers: Option.none() },
            {
                spec: () => Effect.die('unexpected spec'),
                review: () => Effect.die('unexpected review'),
                verify: () => Effect.die('unexpected verify'),
                archive: () => Effect.die('unexpected archive'),
                script: () => Effect.die('unexpected script'),
                build: (input) =>
                    runBuild({ ...input, bindAgent: () => makeAgentFake(() => Effect.fail(new Quota())) }),
            },
            Option.none(),
        ).pipe(
            Effect.provide(makeSandboxFake({ scripts: [{ argv: ['git'], reply: {} }] }).layer),
            Effect.provideService(EventReporter, (source, event) =>
                Effect.sync(() => {
                    if (event.type !== 'run.state.saved' || source.stage !== 'build') {
                        return
                    }

                    expect(git('rev-parse', event.data.ref)).toBe(event.data.revision)
                    saves.push({ source, event })
                }),
            ),
        )
        expect(result.result._tag).toBe('paused')
        expect(saves).toContainEqual({
            source: { stage: 'build', step: 'build', workItem: 'fix-widget' },
            event: {
                type: 'run.state.saved',
                data: expect.objectContaining({ ref: 'refs/loopfab/runs/fix-build-1/fix-widget', status: 'paused' }),
            },
        })
    }),
)
