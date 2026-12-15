import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import type { TestContext } from 'vitest'

import { dependencyKey } from '../key.ts'

const GLOBS = ['pnpm-lock.yaml', '**/package.json']

const repository = (context: TestContext) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-key-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))

    const git = (...args: string[]) =>
        execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], {
            encoding: 'utf8',
        }).trim()

    const commit = (files: Readonly<Record<string, string>>) => {
        for (const [path, data] of Object.entries(files)) {
            execFileSync('mkdir', ['-p', join(root, path, '..')])
            writeFileSync(join(root, path), data)
        }

        git('add', '-A')
        git('commit', '-qm', 'change')

        return git('rev-parse', 'HEAD')
    }

    git('init', '-q', '-b', 'main')

    return { root, commit }
}

describe('dependencyKey', () => {
    it.effect('Same files, same key; a changed lockfile changes it', (context) =>
        Effect.gen(function* () {
            const { root, commit } = repository(context)
            const base = commit({ 'pnpm-lock.yaml': 'a\n', 'package.json': '{}\n', 'apps/cli/package.json': '{}\n' })
            const readme = commit({ 'README.md': 'docs\n' })
            const lockfile = commit({ 'pnpm-lock.yaml': 'b\n' })

            const key = yield* dependencyKey(root, base, GLOBS)

            expect(key).toMatch(/^[0-9a-f]{64}$/)
            expect(yield* dependencyKey(root, readme, GLOBS)).toBe(key)
            expect(yield* dependencyKey(root, lockfile, GLOBS)).not.toBe(key)
            expect(yield* dependencyKey(root, base, GLOBS.toReversed())).toBe(key)
        }),
    )

    it.effect('A nested manifest is part of the key', (context) =>
        Effect.gen(function* () {
            const { root, commit } = repository(context)
            const base = commit({ 'pnpm-lock.yaml': 'a\n', 'apps/cli/package.json': '{}\n' })
            const nested = commit({ 'apps/cli/package.json': '{"x":1}\n' })

            expect(yield* dependencyKey(root, nested, GLOBS)).not.toBe(yield* dependencyKey(root, base, GLOBS))
        }),
    )

    it.effect('No key files: refused with the globs', (context) =>
        Effect.gen(function* () {
            const { root, commit } = repository(context)
            const base = commit({ 'README.md': 'docs\n' })
            const error = yield* Effect.flip(dependencyKey(root, base, ['Cargo.lock']))

            expect(error).toMatchObject({ _tag: 'NoKeyFiles', globs: ['Cargo.lock'] })
        }),
    )

    it.effect('An unknown commit fails with git output', (context) =>
        Effect.gen(function* () {
            const { root, commit } = repository(context)
            commit({ 'pnpm-lock.yaml': 'a\n' })
            const error = yield* Effect.flip(dependencyKey(root, 'f'.repeat(40), GLOBS))

            expect(error._tag).toBe('KeyFailed')
        }),
    )
})
