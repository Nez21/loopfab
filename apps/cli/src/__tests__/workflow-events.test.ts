import { expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { EventSource, RunEvent } from '@loopfab/contracts'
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
        const request = { ...agent, workflow: 'feature', answers: Option.none<string>() }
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
                    id: input.workItem.id,
                    base: input.base,
                    checks: [],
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
                    dropped: [],
                    rejectedDrops: 0,
                }),
            archive: (input) => Effect.succeed({ _tag: 'archived', branch: buildBranch, commit: input.base }),
        }
        const run = (answers: Option.Option<string>) =>
            runWorkflow<never>({ ...request, answers }, stations, Option.none()).pipe(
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
                data: {
                    questions: [{ ...question, number: 1 }],
                    rerun: 'loopfab run feature issues/fix-widget.md --answers <file>',
                },
            },
        })
        const milestones = events.filter(({ event }) => event.type === 'stage.started' || event.type === 'stage.ended')
        expect(milestones.map(({ source, event }) => [source.stage, event.type])).toEqual(
            ['spec', 'spec', 'build', 'review', 'archive'].flatMap((stage) => [
                [stage, 'stage.started'],
                [stage, 'stage.ended'],
            ]),
        )
        expect(
            events.filter(({ event }) => event.type === 'run.state.saved').map(({ event }) => event.data),
        ).toContainEqual(expect.objectContaining({ ref: 'refs/loopfab/runs/workflow/fix-widget', status: 'paused' }))
        expect(received).toEqual([Option.none(), Option.some('left')])
    }).pipe(Effect.provide(sandbox)),
)
