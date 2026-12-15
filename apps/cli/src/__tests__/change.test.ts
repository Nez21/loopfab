import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Option } from 'effect'
import type { TestContext } from 'vitest'

import { runIssue } from '../run.ts'
import { specIssue } from '../spec.ts'

import { buildFake, repositoryFixture, write } from './fixture.ts'

const CHANGE = 'openspec/changes/add-farewell'

const sandbox = makeSandboxFake().layer

const changeFixture = (context: TestContext, shouldCommit = true) => {
    const fixture = repositoryFixture(context)
    rmSync(join(fixture.repository, 'issues'), { force: true, recursive: true })
    write(fixture.repository, `${CHANGE}/proposal.md`, 'Say goodbye.\n')
    write(fixture.repository, `${CHANGE}/tasks.md`, '- [ ] 1.1 Add farewell\n')

    if (shouldCommit) {
        fixture.git('add', 'openspec')
        fixture.git('commit', '--quiet', '-m', 'spec')
    }

    return { ...fixture, base: fixture.git('rev-parse', 'HEAD') }
}

const published = (id: string, base: string) =>
    ({
        _tag: 'published',
        dependencyFiles: [],
        id,
        base,
        branch: `loopfab/build/${id}`,
        commit: 'c'.repeat(40),
        checks: [],
        candidates: [],
        check: { _tag: 'exited', exitCode: 0, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false },
    }) as const

describe('loopfab build on a spec change', () => {
    it.effect('builds a committed change with the adapter prompt and a fixed folder', (context) =>
        Effect.gen(function* () {
            const { request, base } = changeFixture(context)
            const fake = buildFake((input) => published(input.workItem.id, input.base))

            const ran = yield* runIssue({ ...request, issue: CHANGE }, fake.build)

            expect(ran).toMatchObject({ id: 'add-farewell', result: { _tag: 'finished' } })
            const [input] = fake.inputs
            expect(input?.base).toBe(base)
            expect(input?.workItem.id).toBe('add-farewell')
            expect(input?.workItem.body).toContain('openspec instructions apply --change add-farewell')
            expect(input?.fixed).toEqual(Option.some({ directory: CHANGE, editable: ['tasks.md'] }))
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('builds a change folder given from inside it', (context) =>
        Effect.gen(function* () {
            const { request, repository } = changeFixture(context)
            const fake = buildFake((input) => published(input.workItem.id, input.base))

            yield* runIssue({ ...request, cwd: `${repository}/${CHANGE}`, issue: '.' }, fake.build)

            expect(fake.inputs[0]?.workItem.id).toBe('add-farewell')
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect.each([
        ['an uncommitted folder', CHANGE, false, `${CHANGE} is not in the base commit`],
        ['a folder the adapter does not own', 'docs/add-farewell', true, `a change folder must be ${CHANGE}`],
        ['an invalid folder name', 'openspec/changes/Add_Farewell', true, 'Add_Farewell is not a valid ID'],
    ] as const)('refuses %s', ([, folder, commit, reason], context) =>
        Effect.gen(function* () {
            const { request, repository } = changeFixture(context, commit)
            write(repository, `${folder}/proposal.md`, 'x\n')
            const fake = buildFake((input) => published(input.workItem.id, input.base))

            const refused = yield* Effect.flip(runIssue({ ...request, issue: folder }, fake.build))

            expect(refused).toMatchObject({ _tag: 'Refused' })
            expect(refused.reason).toContain(reason)
            expect(fake.inputs).toEqual([])
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('keeps issue builds free of a fixed folder', (context) =>
        Effect.gen(function* () {
            const { request } = repositoryFixture(context)
            const fake = buildFake((input) => published(input.workItem.id, input.base))

            yield* runIssue(request, fake.build)

            expect(fake.inputs[0]?.fixed).toEqual(Option.none())
        }).pipe(Effect.provide(sandbox)),
    )

    it.effect('refuses a directory for loopfab spec', (context) =>
        Effect.gen(function* () {
            const { request } = changeFixture(context)
            const refused = yield* Effect.flip(
                specIssue(
                    {
                        ...request,
                        issue: CHANGE,
                        checkTimeoutSeconds: Option.some(1),
                        maxQuestionRounds: Option.some(3),
                        answers: Option.none(),
                    },
                    () => Effect.die('station must not run'),
                ),
            )

            expect(refused).toMatchObject({
                _tag: 'Refused',
                reason: 'loopfab spec takes an issue file, not a directory',
            })
        }).pipe(Effect.provide(sandbox)),
    )
})
