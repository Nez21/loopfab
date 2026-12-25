import { join, posix } from 'node:path'

import { git, ignoredAdditions, inspectTree } from '@loopfab/attempt'
import { Effect, Option } from 'effect'

import type { FixedDirectory, PathRules } from './model.ts'

const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?)\//s
const TEST_FILE = /^(?:test[_-].+|.+(?:[._-]test|\.spec|_spec)\..+)$/s

const LOOPFAB_CONFIG = /^\.loopfab(?:\/|$)/s

export const DISPUTES = '.loopfab-build/disputes.md'
export const MAX_DISPUTES_BYTES = 16 * 1024

const utf8 = (path: string) => Buffer.from(path, 'latin1').toString('utf8')

const withParents = (path: string) => {
    const segments = path.split('/')

    return segments.map((_, index) => segments.slice(0, index + 1).join('/'))
}

// `**` skips names that start with a dot, so only `folder/` covers everything in a folder.
const matchesRule = (path: string, glob: string) =>
    glob.endsWith('/')
        ? withParents(path).some((parent) => posix.matchesGlob(parent, glob.slice(0, -1)))
        : posix.matchesGlob(path, glob)

const matcher = (globs: readonly string[]) => (path: string) => globs.some((glob) => matchesRule(utf8(path), glob))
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

const byCodePoint = (left: string, right: string) => (left < right ? -1 : Number(left > right))

const readDisputes = Effect.fnUntraced(function* (source: string, blob: string | undefined) {
    if (blob === undefined) {
        return { isTooLarge: false }
    }

    const size = Number((yield* git('intake', source, 'size-disputes', ['cat-file', '-s', blob])).toString('utf8'))

    if (size > MAX_DISPUTES_BYTES) {
        return { isTooLarge: true }
    }

    return {
        isTooLarge: false,
        text: (yield* git('intake', source, 'read-disputes', ['cat-file', 'blob', blob])).toString('utf8'),
    }
})

export const validateCandidate = Effect.fnUntraced(function* (
    directory: string,
    source: string,
    base: string,
    commit: string,
    fixed: Option.Option<FixedDirectory>,
    rules: PathRules,
) {
    const isFixed = isFixedIn(fixed)
    const isConfigured = matcher(rules.protected)
    const isDependency = matcher(rules.dependencyKey)
    const isProtected = (path: string) => LOOPFAB_CONFIG.test(path) || isFixed(path) || isConfigured(path)
    const invalid = { _tag: 'invalid-candidate' } as const

    const original = yield* inspectTree(source, base)
    const candidate = yield* inspectTree(source, commit)

    if (!original || !candidate) {
        return invalid
    }

    const additions: string[] = []
    const tests: string[] = []
    const dependencyFiles: string[] = []
    let changed = 0

    for (const [path, entry] of original) {
        const next = candidate.get(path)

        if (next?.mode === entry.mode && next.object === entry.object) {
            continue
        }

        if (isProtected(path)) {
            return { _tag: 'gate-changed', path: utf8(path) } as const
        }

        if (isTest(path)) {
            tests.push(utf8(path))
        }

        if (isDependency(path)) {
            dependencyFiles.push(utf8(path))
        }

        changed++
    }

    const disputesEntry = original.has(DISPUTES) ? undefined : candidate.get(DISPUTES)

    for (const path of candidate.keys()) {
        if (path === DISPUTES || original.has(path)) {
            continue
        }

        if (isProtected(path)) {
            return { _tag: 'gate-changed', path: utf8(path) } as const
        }

        if (isDependency(path)) {
            dependencyFiles.push(utf8(path))
        }

        additions.push(path)
    }

    if (changed === 0 && additions.length === 0) {
        return { _tag: 'no-changes' } as const
    }

    const read = yield* readDisputes(source, disputesEntry?.object)

    if (read.isTooLarge) {
        return invalid
    }

    const disputes = read.text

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

    if (disputesEntry !== undefined) {
        yield* git('intake', source, 'remove-disputes', ['update-index', '-z', '--index-info'], {
            ...index,
            input: Buffer.from(`0 ${'0'.repeat(base.length)}\t${DISPUTES}\0`, 'latin1'),
        })
    }

    const tree = yield* git('intake', source, 'write-filtered-tree', ['write-tree'], index)
    const originalTree = yield* git('intake', source, 'resolve-base-tree', ['rev-parse', base + '^{tree}'])

    return tree.equals(originalTree)
        ? ({ _tag: 'no-changes' } as const)
        : ({
              _tag: 'validated',
              tree: tree.toString('utf8').trim(),
              changedTests: tests,
              dependencyFiles: dependencyFiles.toSorted(byCodePoint),
              ...(disputes !== undefined && { disputes }),
          } as const)
})
