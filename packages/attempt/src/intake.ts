import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'

import { Effect } from 'effect'

import { fromNode, stageFailure } from './failure.ts'
import { CANDIDATE_REF, fetchArgs, git, runGit } from './git.ts'

const TREE_ENTRY = /^(100644|100755|120000) blob ([0-9a-f]+)\t/s

export type Tree = Map<string, { readonly mode: string; readonly object: string }>

export const inspectTree = Effect.fnUntraced(function* (source: string, commit: string) {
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

export const ignoredAdditions = Effect.fnUntraced(function* (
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
        return yield* stageFailure('intake', 'match-base-ignores', {
            exitCode: result.code,
            detail: result.stderr.toString('utf8'),
        })
    }

    return result.output
})

export const fetchCandidate = Effect.fnUntraced(function* (
    source: string,
    base: string,
    bundle: string,
    commit: string,
) {
    const heads = yield* runGit('intake', source, 'list-bundle-heads', ['bundle', 'list-heads', bundle])

    if (heads.code !== 0 || heads.output.toString('utf8') !== `${commit} ${CANDIDATE_REF}\n`) {
        return false
    }

    const verified = yield* runGit('intake', source, 'verify-bundle', ['bundle', 'verify', bundle])

    if (verified.code !== 0) {
        return false
    }

    const fetched = yield* runGit('intake', source, 'fetch-bundle', [
        '-c',
        'fetch.fsckObjects=true',
        ...fetchArgs(bundle, `${CANDIDATE_REF}:${CANDIDATE_REF}`),
    ])

    if (fetched.code !== 0) {
        return false
    }

    const parents = yield* runGit('intake', source, 'inspect-parents', [
        'rev-list',
        '--parents',
        '-n',
        '1',
        CANDIDATE_REF,
    ])

    return parents.code === 0 && parents.output.toString('utf8').trim() === `${commit} ${base}`
})
