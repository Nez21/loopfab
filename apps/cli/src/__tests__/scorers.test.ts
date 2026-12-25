import { writeFileSync } from 'node:fs'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { MAX_SCORERS, MAX_SCORER_BYTES, loadScorers } from '../scorers.ts'

import { repositoryFixture, write } from './fixture.ts'

const LABELS = 'labels:\n  - { value: minimal, score: 1, description: On topic }\n  - { value: scattered, score: 0 }\n'
const scorer = (header = `${LABELS}passingScore: 0.5\n`, body = 'Judge the scope.\n') => `---\n${header}---\n${body}`

const load = (
    context: Parameters<typeof repositoryFixture>[0],
    files: Readonly<Record<string, string>>,
    adjust: (git: ReturnType<typeof repositoryFixture>['git']) => void = () => {},
) => {
    const { repository, git } = repositoryFixture(context)

    for (const [path, contents] of Object.entries(files)) {
        write(repository, `.loopfab/scorers/${path}`, contents)
    }

    git('add', '--all', '--', ':!issues')
    adjust(git)
    git('commit', '--quiet', '--allow-empty', '-m', 'scorers')

    return loadScorers(repository, git('rev-parse', 'HEAD'))
}

describe('loadScorers', () => {
    it.effect('loads scorers in name order', (context) =>
        Effect.gen(function* () {
            const scorers = yield* load(context, {
                'tests.md': scorer(`target: build\ndescription: Uses tests\n${LABELS}passingScore: 1\n`),
                'scope.md': scorer(),
            })

            expect(scorers).toEqual([
                {
                    name: 'scope',
                    object: expect.stringMatching(/^[0-9a-f]{40}$/),
                    target: 'change',
                    labels: [
                        { value: 'minimal', score: 1, description: 'On topic' },
                        { value: 'scattered', score: 0 },
                    ],
                    passingScore: 0.5,
                    rubric: 'Judge the scope.\n',
                },
                expect.objectContaining({ name: 'tests', target: 'build', passingScore: 1 }),
            ])
        }),
    )

    it.effect('finds none in a repository without the folder', (context) =>
        Effect.gen(function* () {
            expect(yield* load(context, {})).toEqual([])
        }),
    )

    const many = Array.from({ length: 21 }, (_, index) => `  - { value: l${index}, score: ${index === 0 ? 0 : 1} }\n`)

    it.effect.each([
        ['no frontmatter', 'Judge it.\n', 'needs YAML frontmatter'],
        ['broken YAML', scorer('labels: [\n'), ''],
        ['an alias', scorer('labels: &a []\npassingScore: *a\n'), ''],
        ['an unknown key', scorer(`${LABELS}passingScore: 0.5\nmodel: x\n`), 'model'],
        ['an unknown target', scorer(`${LABELS}passingScore: 0.5\ntarget: deploy\n`), 'target'],
        ['no passing score', scorer(LABELS), 'passingScore'],
        ['one label', scorer('labels: [{ value: a, score: 1 }]\npassingScore: 0.5\n'), 'labels'],
        ['21 labels', scorer(`labels:\n${many.join('')}passingScore: 0.5\n`), 'labels'],
        [
            'a score over 1',
            scorer('labels: [{ value: a, score: 2 }, { value: b, score: 0 }]\npassingScore: 1\n'),
            'score',
        ],
        [
            'a repeated label',
            scorer('labels: [{ value: a, score: 1 }, { value: a, score: 0 }]\npassingScore: 1\n'),
            'every label needs its own value',
        ],
        [
            'labels that all pass',
            scorer('labels: [{ value: a, score: 1 }, { value: b, score: 0.5 }]\npassingScore: 0.5\n'),
            'no label scores below passingScore',
        ],
        [
            'labels that never pass',
            scorer('labels: [{ value: a, score: 0.1 }, { value: b, score: 0 }]\npassingScore: 0.5\n'),
            'no label scores at or above passingScore',
        ],
        ['a blank rubric', scorer(undefined, ' \n'), 'the rubric is blank'],
        ['a large file', scorer(undefined, 'x'.repeat(MAX_SCORER_BYTES)), 'is larger than'],
    ] as const)('refuses %s', ([, contents, reason], context) =>
        Effect.gen(function* () {
            const refused = yield* Effect.flip(load(context, { 'scope.md': contents }))

            expect(refused.reason).toContain('.loopfab/scorers/scope.md: ')
            expect(refused.reason).toContain(reason)
        }),
    )

    it.effect.each([
        ['another extension', 'scope.yaml'],
        ['a subfolder', 'scope/scorer.md'],
        ['an invalid name', 'Scope_1.md'],
    ] as const)('refuses %s', ([, path], context) =>
        Effect.gen(function* () {
            const refused = yield* Effect.flip(load(context, { [path]: scorer() }))

            expect(refused.reason).toContain(`.loopfab/scorers/${path}: `)
        }),
    )

    it.effect('refuses a symbolic link', (context) =>
        Effect.gen(function* () {
            const refused = yield* Effect.flip(
                load(context, {}, (git) => {
                    const object = git('hash-object', '-w', 'tracked.txt')
                    git('update-index', '--add', '--cacheinfo', `120000,${object},.loopfab/scorers/scope.md`)
                }),
            )

            expect(refused.reason).toBe('.loopfab/scorers/scope.md: must be a regular file')
        }),
    )

    it.effect('refuses text that is not UTF-8', (context) =>
        Effect.gen(function* () {
            const { repository, git } = repositoryFixture(context)
            write(repository, '.loopfab/scorers/scope.md', '')
            writeFileSync(`${repository}/.loopfab/scorers/scope.md`, Buffer.from([255, 254]))
            git('add', '.loopfab')
            git('commit', '--quiet', '-m', 'scorers')
            const refused = yield* Effect.flip(loadScorers(repository, git('rev-parse', 'HEAD')))

            expect(refused.reason).toBe('.loopfab/scorers/scope.md: is not UTF-8 text')
        }),
    )

    it.effect('refuses too many scorers', (context) =>
        Effect.gen(function* () {
            const files = Array.from({ length: MAX_SCORERS + 1 }, (_, index) => [`s${index}.md`, scorer()] as const)
            const refused = yield* Effect.flip(load(context, Object.fromEntries(files)))

            expect(refused.reason).toBe(`.loopfab/scorers: holds more than ${MAX_SCORERS} scorers`)
        }),
    )
})
