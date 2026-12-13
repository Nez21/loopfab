import { expect, it } from '@effect/vitest'
import { QUESTIONS_FILE } from '@loopfab/attempt'
import { AgentError, Spec, listProblems } from '@loopfab/contracts'
import { makeAgentFake, makeRunStateFake } from '@loopfab/contracts/testing'
import { SandboxLive, WORK } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Layer, Option } from 'effect'

import { runSpec } from '../index.ts'

import { specFixture } from './fixture.ts'

const shell = (vm: Vm, script: string) =>
    vm.exec({ cmd: 'sh', args: ['-c', script], cwd: WORK }).pipe(
        Effect.mapError(() => new AgentError({ reason: 'runtime' })),
        Effect.flatMap((exec) =>
            exec.exitCode === 0 ? Effect.void : new AgentError({ reason: 'exit', exitCode: exec.exitCode }),
        ),
    )

const ASK = `mkdir -p specs/smoke && printf draft > specs/smoke/draft.md && printf '%s' '{"questions":[{"question":"Which colour?","options":["blue","red"]}]}' > ${QUESTIONS_FILE}`
const ANSWER = 'test -f specs/smoke/draft.md && printf blue > specs/smoke/spec.md && printf x > other.txt'

const spec = Layer.succeed(Spec, {
    draft: (item) => ({ directory: `specs/${item.id}`, prompt: `Draft specs/${item.id}` }),
    revise: (item, feedback) => ({ directory: `specs/${item.id}`, prompt: `Revise specs/${item.id}: ${feedback}` }),
    check: (item) => `test "$(cat specs/${item.id}/spec.md)" = blue && echo ok || echo missing-answer`,
    problems: (_item, output) =>
        Effect.succeed(output.stdout.trim() === 'ok' ? [] : [{ message: output.stdout.trim() }]),
    repairPrompt: (_item, problems) => listProblems(problems),
    implementation: (id) => ({ directory: `specs/${id}`, prompt: `Implement specs/${id}`, editable: ['tasks.md'] }),
    conformance: (id) => ({ directory: `specs/${id}`, prompt: 'Compare' }),
    archive: (id) => ({ directory: `specs/${id}`, command: 'true', paths: ['specs/'] }),
    scenarios: () => ({ command: 'true', read: () => Effect.succeed([]) }),
})

it.live.skipIf(process.env['LOOPFAB_SPEC_STATION_SMOKE'] !== '1')(
    'pauses on real guest questions, resumes from the checkpoint with answers and publishes only the draft',
    (context) =>
        Effect.gen(function* () {
            const image = process.env['LOOPFAB_SPEC_STATION_SMOKE_IMAGE']

            if (!image) {
                throw new Error('Set LOOPFAB_SPEC_STATION_SMOKE_IMAGE to a cached compatible image digest')
            }

            const run = specFixture(context, [])
            const input = {
                ...run.input,
                workItem: { id: 'smoke', body: 'Pick a colour' },
                agentVm: { label: 'spec-agent', image },
                checkImage: image,
                checkTimeoutMs: 30_000,
                bindAgent: (vm: Vm) => makeAgentFake((prompt) => shell(vm, prompt.includes('Answers:') ? ANSWER : ASK)),
            }

            const paused = yield* runSpec(input)
            expect(paused).toMatchObject({ _tag: 'questions', questions: [{ question: 'Which colour?' }] })

            const outcome = yield* runSpec({ ...input, answers: Option.some('blue') })
            expect(outcome).toMatchObject({ _tag: 'published', branch: 'loopfab/spec/smoke' })
            expect(run.git('diff', '--name-only', run.base, 'loopfab/spec/smoke').split('\n')).toEqual([
                'specs/smoke/draft.md',
                'specs/smoke/spec.md',
            ])
        }).pipe(Effect.provide([SandboxLive, spec, makeRunStateFake()])),
    240_000,
)
