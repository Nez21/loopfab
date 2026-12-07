import { join, posix } from 'node:path'

import { fetchCandidate, git, ignoredAdditions, inspectTree } from '@loopfab/attempt'
import { Effect, Option } from 'effect'

import type { FixedDirectory } from './model.ts'

const PROTECTED =
    /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|pnpm-workspace\.yaml|\.npmrc|nx\.json|tsconfig.*\.json|\.oxlintrc\.json|.*\.config\..*)$/s
const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?)\//s
const TEST_FILE = /^(?:test[_-].+|.+(?:[._-]test|\.spec|_spec)\..+)$/s

const LOOPFAB_CONFIG = /^\.loopfab(?:\/|$)/s

const isProtected = (path: string) => PROTECTED.test(posix.basename(path)) || LOOPFAB_CONFIG.test(path)
const isTest = (path: string) => TEST_DIRECTORY.test(path) || TEST_FILE.test(posix.basename(path))

const latin1 = (text: string) => Buffer.from(text, 'utf8').toString('latin1')

const isFixedIn = (fixed: Option.Option<FixedDirectory>) =>
    Option.match(fixed, {
        onNone: () => () => false,
        onSome: ({ directory, editable }) => {
            const root = latin1(directory)
            const allowed = new Set(editable.map((name) => `${root}/${latin1(name)}`))

            return (path: string) => path.startsWith(`${root}/`) && !allowed.has(path)
        },
    })

export const isValidFixed = ({ directory, editable }: FixedDirectory) =>
    posix.normalize(directory) === directory &&
    !posix.isAbsolute(directory) &&
    !directory.split('/').includes('..') &&
    directory !== '.' &&
    !directory.endsWith('/') &&
    editable.every((name) => name !== '' && name !== '.' && name !== '..' && !name.includes('/'))

export const validateCandidate = Effect.fnUntraced(function* (
    directory: string,
    source: string,
    base: string,
    bundle: string,
    commit: string,
    fixed: Option.Option<FixedDirectory>,
) {
    const isFixed = isFixedIn(fixed)
    const invalid = { _tag: 'invalid-candidate' } as const

    if (!(yield* fetchCandidate(source, base, bundle, commit))) {
        return invalid
    }

    const original = yield* inspectTree(source, base)
    const candidate = yield* inspectTree(source, commit)

    if (!original || !candidate) {
        return invalid
    }

    const additions: string[] = []
    const tests: string[] = []
    let changed = 0

    for (const [path, entry] of original) {
        const next = candidate.get(path)

        if (next?.mode === entry.mode && next.object === entry.object) {
            continue
        }

        if (isProtected(path) || isFixed(path)) {
            return { _tag: 'gate-changed', path: Buffer.from(path, 'latin1').toString('utf8') } as const
        }

        if (isTest(path)) {
            tests.push(Buffer.from(path, 'latin1').toString('utf8'))
        }

        changed++
    }

    for (const path of candidate.keys()) {
        if (original.has(path)) {
            continue
        }

        if (isProtected(path) || isFixed(path)) {
            return { _tag: 'gate-changed', path: Buffer.from(path, 'latin1').toString('utf8') } as const
        }

        additions.push(path)
    }

    if (tests.length > 0) {
        return { _tag: 'tests-changed', paths: tests } as const
    }

    if (changed === 0 && additions.length === 0) {
        return { _tag: 'no-changes' } as const
    }

    const index = { env: { GIT_INDEX_FILE: join(directory, 'filtered.index') } }
    yield* git('intake', source, 'read-candidate-tree', ['read-tree', commit], index)

    if (additions.length > 0) {
        const ignored = yield* ignoredAdditions(directory, source, original, additions)

        if (ignored.length > 0) {
            const paths = ignored.toString('latin1').split('\0')
            paths.pop()
            const removal = `0 ${'0'.repeat(base.length)}\t`
            yield* git('intake', source, 'remove-ignored-additions', ['update-index', '-z', '--index-info'], {
                ...index,
                input: Buffer.from(`${removal}${paths.join(`\0${removal}`)}\0`, 'latin1'),
            })
        }
    }

    const tree = yield* git('intake', source, 'write-filtered-tree', ['write-tree'], index)
    const originalTree = yield* git('intake', source, 'resolve-base-tree', ['rev-parse', base + '^{tree}'])

    return tree.equals(originalTree)
        ? ({ _tag: 'no-changes' } as const)
        : ({ _tag: 'validated', tree: tree.toString('utf8').trim() } as const)
})
