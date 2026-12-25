import { existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Deferred, Effect, Fiber } from 'effect'

import { MAX_SKILLS_BYTES, MAX_SKILL_FILES, loadSkills, writeSkills } from '../skills.ts'
import type { SkillFile } from '../skills.ts'

import { repositoryFixture, write } from './fixture.ts'

type Context = Parameters<typeof repositoryFixture>[0]

const ROOT = '.loopfab/skills'
const skill = (name: string, body = '') => `---\nname: ${name}\ndescription: Use it.\nlicense: MIT\n---\n${body}`

const committed = (context: Context, arrange: (repository: string) => void) => {
    const { repository, git } = repositoryFixture(context)
    arrange(repository)
    git('add', '-A')
    git('commit', '--allow-empty', '-m', 'skills')

    return { repository, git, base: git('rev-parse', 'HEAD') }
}

const only = (path: string, text: string) => (root: string) => write(root, `${ROOT}/${path}`, text)

const textOf = (files: readonly SkillFile[] = []) =>
    Object.fromEntries(files.map(({ path, contents }) => [path, Buffer.from(contents).toString('utf8')]))

describe('loading skills', () => {
    it.effect('is empty without the folder, even when the worktree has one', (context) =>
        Effect.gen(function* () {
            const { repository, base } = repositoryFixture(context)
            write(repository, `${ROOT}/testing/SKILL.md`, skill('testing'))

            expect(yield* loadSkills(repository, base)).toEqual({})
        }),
    )

    it.effect('gives a shared skill to every stage and a stage skill to its own', (context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, (root) => {
                write(root, `${ROOT}/testing/SKILL.md`, skill('testing'))
                write(root, `${ROOT}/testing/notes.md`, 'Notes.\n')
                write(root, `${ROOT}/@verify/testing/SKILL.md`, skill('testing', 'Verify.\n'))
                write(root, `${ROOT}/@review/threat-model/SKILL.md`, skill('threat-model'))
            })
            const { spec, build, review, verify } = yield* loadSkills(repository, base)
            const shared = { 'testing/SKILL.md': skill('testing'), 'testing/notes.md': 'Notes.\n' }

            expect(textOf(spec)).toEqual(shared)
            expect(textOf(build)).toEqual(shared)
            expect(textOf(review)).toEqual({ ...shared, 'threat-model/SKILL.md': skill('threat-model') })
            expect(textOf(verify)).toEqual({ 'testing/SKILL.md': skill('testing', 'Verify.\n') })
        }),
    )

    it.effect('leaves the other stages empty when only one stage has skills', (context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, (root) =>
                write(root, `${ROOT}/@review/testing/SKILL.md`, skill('testing')),
            )

            expect(Object.keys(yield* loadSkills(repository, base))).toEqual(['review'])
        }),
    )

    it.effect('accepts exactly the limits', (context) =>
        Effect.gen(function* () {
            const main = skill('testing')
            const { repository, base } = committed(context, (root) => {
                write(root, `${ROOT}/testing/SKILL.md`, main)
                write(root, `${ROOT}/testing/data.txt`, 'x'.repeat(MAX_SKILLS_BYTES - main.length))

                for (let index = 2; index < MAX_SKILL_FILES; index += 1) {
                    write(root, `${ROOT}/testing/empty/${index}`, '')
                }
            })

            expect((yield* loadSkills(repository, base)).build).toHaveLength(MAX_SKILL_FILES)
        }),
    )

    const NAME_RULE = 'a skill name is lowercase letters, digits and single hyphens, at most 64 characters'
    const DESCRIPTION_RULE = 'description must be text of 1 to 1024 characters'

    it.effect.each([
        ['@deploy: is not a stage; use @spec, @build, @review, @verify', only('@deploy/release/SKILL.md', 'x')],
        ['README.md: is outside a skill folder', only('README.md', 'x')],
        ['@review/README.md: is outside a skill folder', only('@review/README.md', 'x')],
        ['testing: has no SKILL.md', only('testing/skill.md', skill('testing'))],
        [`Testing: ${NAME_RULE}`, only('Testing/SKILL.md', skill('Testing'))],
        [`a--b: ${NAME_RULE}`, only('a--b/SKILL.md', skill('a--b'))],
        [`${'a'.repeat(65)}: ${NAME_RULE}`, only(`${'a'.repeat(65)}/SKILL.md`, skill('a'.repeat(65)))],
        ['testing/SKILL.md: needs YAML frontmatter between `---` lines', only('testing/SKILL.md', '# Testing\n')],
        ['testing/SKILL.md: name must be the folder name, "testing"', only('testing/SKILL.md', skill('tests'))],
        [
            '@verify/testing/SKILL.md: name must be the folder name, "testing"',
            only('@verify/testing/SKILL.md', '---\ndescription: Use it.\n---\n'),
        ],
        [`testing/SKILL.md: ${DESCRIPTION_RULE}`, only('testing/SKILL.md', '---\nname: testing\n---\n')],
        [
            `testing/SKILL.md: ${DESCRIPTION_RULE}`,
            only('testing/SKILL.md', `---\nname: testing\ndescription: ${'x'.repeat(1025)}\n---\n`),
        ],
        [
            'testing/SKILL.md: is not UTF-8 text',
            (root: string) => {
                write(root, `${ROOT}/testing/SKILL.md`, '')
                writeFileSync(join(root, ROOT, 'testing/SKILL.md'), Buffer.from([97, 255]))
            },
        ],
        [
            'testing/link.md: must be a regular file',
            (root: string) => {
                write(root, `${ROOT}/testing/SKILL.md`, skill('testing'))
                symlinkSync('SKILL.md', join(root, ROOT, 'testing/link.md'))
            },
        ],
    ] as const)('refuses %s', ([reason, arrange], context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, arrange)

            expect((yield* Effect.flip(loadSkills(repository, base))).reason).toBe(`${ROOT}/${reason}`)
        }),
    )

    it.effect.each([
        [
            `holds more than ${MAX_SKILLS_BYTES} bytes`,
            (root: string) =>
                write(root, `${ROOT}/testing/data.txt`, 'x'.repeat(MAX_SKILLS_BYTES + 1 - skill('testing').length)),
        ],
        [
            `holds more than ${MAX_SKILL_FILES} files`,
            (root: string) => {
                for (let index = 0; index < MAX_SKILL_FILES; index += 1) {
                    write(root, `${ROOT}/testing/${index}`, '')
                }
            },
        ],
    ] as const)('refuses a folder that %s', ([reason, arrange], context) =>
        Effect.gen(function* () {
            const { repository, base } = committed(context, (root) => {
                write(root, `${ROOT}/testing/SKILL.md`, skill('testing'))
                arrange(root)
            })

            expect((yield* Effect.flip(loadSkills(repository, base))).reason).toBe(`${ROOT}: ${reason}`)
        }),
    )
})

const FILES: readonly SkillFile[] = [
    { path: 'testing/SKILL.md', contents: Buffer.from(skill('testing')), isExecutable: false },
]

describe('writing skills', () => {
    it.effect('keeps bytes and executable bits from the commit', (context) =>
        Effect.gen(function* () {
            const bytes = Buffer.from([0, 255, 10, 13])
            const { repository, git } = committed(context, (root) => {
                write(root, `${ROOT}/testing/SKILL.md`, skill('testing'))
                write(root, `${ROOT}/testing/scripts/new.sh`, '#!/bin/sh\n')
                writeFileSync(join(root, ROOT, 'testing/data.bin'), bytes)
            })
            git('update-index', '--chmod=+x', `${ROOT}/testing/scripts/new.sh`)
            git('commit', '-m', 'executable')
            const { build = [] } = yield* loadSkills(repository, git('rev-parse', 'HEAD'))
            const directory = yield* writeSkills(build)
            const isExecutable = (path: string) => (statSync(join(directory, path)).mode & 0o111) !== 0

            expect(readFileSync(join(directory, 'testing/data.bin'))).toEqual(bytes)
            expect(isExecutable('testing/scripts/new.sh')).toBe(true)
            expect(isExecutable('testing/SKILL.md')).toBe(false)
        }),
    )

    it.effect('removes the folder after success and failure', () =>
        Effect.gen(function* () {
            const seen: string[] = []
            const use = writeSkills(FILES).pipe(Effect.tap((path) => Effect.sync(() => void seen.push(path))))
            yield* Effect.scoped(use)
            yield* Effect.exit(Effect.scoped(use.pipe(Effect.andThen(Effect.fail('stage')))))

            expect(seen).toHaveLength(2)
            expect(seen.filter((path) => existsSync(path))).toEqual([])
        }),
    )

    it.effect('removes the folder after an interruption', () =>
        Effect.gen(function* () {
            const written = yield* Deferred.make<string>()
            const fiber = yield* writeSkills(FILES).pipe(
                Effect.flatMap((path) => Deferred.succeed(written, path)),
                Effect.andThen(Effect.never),
                Effect.scoped,
                Effect.forkChild,
            )
            const directory = yield* Deferred.await(written)
            expect(existsSync(join(directory, 'testing/SKILL.md'))).toBe(true)
            yield* Fiber.interrupt(fiber)

            expect(existsSync(directory)).toBe(false)
        }),
    )
})
