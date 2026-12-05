import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'

import { Effect } from 'effect'

import { buildFailure, fromNode } from './failure.ts'
import { CANDIDATE_REF, fetchArgs, git, runGit } from './git.ts'

const PROTECTED =
    /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|pnpm-workspace\.yaml|\.npmrc|nx\.json|tsconfig.*\.json|\.oxlintrc\.json|.*\.config\..*)$/s
const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?)\//s
const TEST_FILE = /^(?:test[_-].+|.+(?:[._-]test|\.spec|_spec)\..+)$/s
const TREE_ENTRY = /^(100644|100755|120000) blob ([0-9a-f]+)\t/s

const isProtected = (path: string) => PROTECTED.test(posix.basename(path))
const isTest = (path: string) => TEST_DIRECTORY.test(path) || TEST_FILE.test(posix.basename(path))

type Tree = Map<string, { readonly mode: string; readonly object: string }>

const inspectTree = Effect.fnUntraced(function* (source: string, commit: string) {
    const output = yield* git('intake', source, 'inspect-tree', ['ls-tree', '-rz', '--full-tree', commit])
    const entries = output.toString('latin1').split('\0')
    entries.pop()
    const tree: Tree = new Map()

    for (const entry of entries) {
        const match = TREE_ENTRY.exec(entry)

        if (!match?.[1] || !match[2]) {
            return
        }

        tree.set(entry.slice(match[0].length), { mode: match[1], object: match[2] })
    }

    return tree
})

const materializeIgnore = (action: () => Promise<unknown>) =>
    Effect.tryPromise({
        try: action,
        catch: fromNode('intake', 'materialize-base-ignores'),
    }).pipe(Effect.uninterruptible)

const ignoredAdditions = Effect.fnUntraced(function* (
    directory: string,
    source: string,
    base: Tree,
    additions: readonly string[],
) {
    const work = join(directory, 'ignore-worktree')

    yield* materializeIgnore(() => mkdir(work))

    for (const [path, entry] of base) {
        if (entry.mode === '120000' || posix.basename(path) !== '.gitignore') {
            continue
        }

        const contents = yield* git('intake', source, 'read-base-ignore', ['cat-file', 'blob', entry.object])
        const parent = Buffer.concat([Buffer.from(`${work}/`), Buffer.from(dirname(path), 'latin1')])
        const target = Buffer.concat([Buffer.from(`${work}/`), Buffer.from(path, 'latin1')])
        yield* materializeIgnore(() => mkdir(parent, { recursive: true }))
        yield* materializeIgnore(() => writeFile(target, contents, { flag: 'wx' }))
    }

    const result = yield* runGit(
        'intake',
        source,
        'match-base-ignores',
        [
            '--git-dir=.',
            `--work-tree=${work}`,
            '-c',
            'core.bare=false',
            '-c',
            'core.excludesFile=/dev/null',
            'check-ignore',
            '--no-index',
            '--stdin',
            '-z',
        ],
        { input: Buffer.from(`${additions.join('\0')}\0`, 'latin1') },
    )

    if (result.code !== 0 && result.code !== 1) {
        return yield* buildFailure('intake', 'match-base-ignores', {
            exitCode: result.code,
            detail: result.stderr.toString('utf8'),
        })
    }

    return result.output
})

export const validateCandidate = Effect.fnUntraced(function* (
    directory: string,
    source: string,
    base: string,
    bundle: string,
    commit: string,
) {
    const invalid = { _tag: 'invalid-candidate' } as const
    const heads = yield* runGit('intake', source, 'list-bundle-heads', ['bundle', 'list-heads', bundle])

    if (heads.code !== 0 || heads.output.toString('utf8') !== `${commit} ${CANDIDATE_REF}\n`) {
        return invalid
    }

    const verified = yield* runGit('intake', source, 'verify-bundle', ['bundle', 'verify', bundle])

    if (verified.code !== 0) {
        return invalid
    }

    const fetched = yield* runGit('intake', source, 'fetch-bundle', [
        '-c',
        'fetch.fsckObjects=true',
        ...fetchArgs(bundle, `${CANDIDATE_REF}:${CANDIDATE_REF}`),
    ])

    if (fetched.code !== 0) {
        return invalid
    }

    const parents = yield* runGit('intake', source, 'inspect-parents', [
        'rev-list',
        '--parents',
        '-n',
        '1',
        CANDIDATE_REF,
    ])

    if (parents.code !== 0 || parents.output.toString('utf8').trim() !== `${commit} ${base}`) {
        return invalid
    }

    const original = yield* inspectTree(source, base)
    const candidate = yield* inspectTree(source, commit)

    if (!original || !candidate) {
        return invalid
    }

    const additions: string[] = []
    let changed = 0

    for (const [path, entry] of original) {
        const next = candidate.get(path)

        if (next?.mode === entry.mode && next.object === entry.object) {
            continue
        }

        if (isProtected(path) || isTest(path)) {
            return { _tag: 'gate-changed', path: Buffer.from(path, 'latin1').toString('utf8') } as const
        }

        changed++
    }

    for (const path of candidate.keys()) {
        if (original.has(path)) {
            continue
        }

        if (isProtected(path)) {
            return { _tag: 'gate-changed', path: Buffer.from(path, 'latin1').toString('utf8') } as const
        }

        additions.push(path)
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
