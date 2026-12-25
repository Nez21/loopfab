import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { isPathMatch } from '@loopfab/build'
import { transcriptReferencePrefix } from '@loopfab/contracts'
import { Effect, Schema } from 'effect'

import { git } from './git.ts'

const LOOPFAB_FOLDER = '.loopfab'
const TRIAL_REFERENCES = 'refs/loopfab/trials/'
const PATHS_PER_CALL = 200
const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+)\t(.*)$/s
const IDENTITY = ['-c', 'user.name=loopfab', '-c', 'user.email=loopfab@localhost', '-c', 'commit.gpgSign=false']

export class TrialFailure extends Schema.TaggedError<TrialFailure>()('TrialFailure', { reason: Schema.String }) {}

export interface LoopfabFile {
    readonly path: string
    readonly contents: Uint8Array
    readonly isExecutable: boolean
}

export interface AddedFiles {
    readonly from: string
    readonly paths: readonly string[]
}

const run = (cwd: string, purpose: string, args: readonly string[]) =>
    git(cwd, args).pipe(
        Effect.flatMap(({ code, stdout }) =>
            code === 0 ? Effect.succeed(stdout) : Effect.fail(new TrialFailure({ reason: `cannot ${purpose}` })),
        ),
    )

const onDisk = <A>(purpose: string, use: () => Promise<A>) =>
    Effect.tryPromise({ try: use, catch: () => new TrialFailure({ reason: `cannot ${purpose}` }) })

export const temporaryFolder = Effect.acquireRelease(
    onDisk('create a temporary folder', () => mkdtemp(join(tmpdir(), 'loopfab-bench-'))),
    (directory) =>
        Effect.promise(() => rm(directory, { recursive: true, force: true })).pipe(
            Effect.catchCause(() => Effect.logWarning(`cannot remove ${directory}`)),
        ),
)

export const hasCommit = (repository: string, commit: string) =>
    git(repository, ['cat-file', '-e', commit + '^{commit}']).pipe(Effect.map(({ code }) => code === 0))

const listTree = Effect.fnUntraced(function* (repository: string, commit: string) {
    const listed = yield* run(repository, `list the files of ${commit}`, ['ls-tree', '-r', '-z', '--full-tree', commit])

    return listed
        .split('\0')
        .map((line) => {
            const [, mode = '', type = '', object = '', path = ''] = ENTRY.exec(line) ?? []

            return { mode, type, object, path }
        })
        .filter(({ type }) => type === 'blob')
})

export const matchingFiles = Effect.fnUntraced(function* (repository: string, { from, paths }: AddedFiles) {
    const files = yield* listTree(repository, from)

    return files.filter(({ path }) => paths.some((glob) => isPathMatch(path, glob)))
})

const createRepository = Effect.fnUntraced(function* (directory: string, like: string) {
    const format = (yield* run(like, 'read the object format', ['rev-parse', '--show-object-format'])).trim()
    yield* onDisk('create a repository', () => mkdir(directory))
    yield* run(directory, 'create a repository', [
        'init',
        '--quiet',
        '--template=',
        '--initial-branch=main',
        `--object-format=${format}`,
    ])
})

const fetchCommit = (repository: string, from: string, commit: string, reference?: string) =>
    run(repository, `copy commit ${commit}`, [
        '-c',
        'protocol.version=2',
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        from,
        reference === undefined ? commit : `+${commit}:${reference}`,
    ])

const commitLoopfabFolder = Effect.fnUntraced(function* (
    directory: string,
    files: readonly LoopfabFile[],
    message: string,
) {
    yield* onDisk('write the config of a trial', async () => {
        await rm(join(directory, LOOPFAB_FOLDER), { recursive: true, force: true })

        for (const { path, contents, isExecutable } of files) {
            const target = join(directory, path)
            await mkdir(dirname(target), { recursive: true })
            await writeFile(target, contents)
            await chmod(target, isExecutable ? 0o755 : 0o644)
        }
    })
    yield* run(directory, 'add the config of a trial', ['add', '--all', '--force', '--', LOOPFAB_FOLDER])
    yield* run(directory, 'commit the config of a trial', ['commit', '--quiet', '--allow-empty', '-m', message])
})

export const createTrialRepository = Effect.fnUntraced(function* (
    directory: string,
    source: {
        readonly repository: string
        readonly base: string
        readonly files: readonly LoopfabFile[]
        readonly author: { readonly name: string; readonly email: string }
    },
) {
    yield* createRepository(directory, source.repository)
    const settings = {
        'user.name': source.author.name,
        'user.email': source.author.email,
        'commit.gpgSign': 'false',
        'core.autocrlf': 'false',
    }

    for (const [name, value] of Object.entries(settings)) {
        yield* run(directory, `set ${name}`, ['config', name, value])
    }

    yield* fetchCommit(directory, source.repository, source.base)
    yield* run(directory, 'check out the base of a trial', ['checkout', '--quiet', '-B', 'main', source.base])
    yield* commitLoopfabFolder(directory, source.files, 'configure loopfab')
})

export const restoreLoopfabFolder = (directory: string, files: readonly LoopfabFile[]) =>
    commitLoopfabFolder(directory, files, 'restore the loopfab config')

export const createCheckCommit = Effect.fnUntraced(function* (
    directory: string,
    build: { readonly repository: string; readonly commit: string },
    added: (AddedFiles & { readonly repository: string }) | undefined,
) {
    yield* createRepository(directory, build.repository)
    yield* fetchCommit(directory, build.repository, build.commit, 'refs/heads/build')

    if (added === undefined) {
        return build.commit
    }

    yield* fetchCommit(directory, added.repository, added.from)
    const files = yield* matchingFiles(directory, added)
    yield* run(directory, 'read the build of a trial', ['read-tree', build.commit])

    for (let start = 0; start < files.length; start += PATHS_PER_CALL) {
        const entries = files
            .slice(start, start + PATHS_PER_CALL)
            .flatMap(({ mode, object, path }) => ['--cacheinfo', `${mode},${object},${path}`])
        yield* run(directory, 'add the files of a check', ['update-index', '--add', '--replace', ...entries])
    }

    const tree = (yield* run(directory, 'write the tree of a check', ['write-tree'])).trim()
    const commit = (yield* run(directory, 'commit the files of a check', [
        ...IDENTITY,
        'commit-tree',
        tree,
        '-p',
        build.commit,
        '-m',
        'add the files of the check',
    ])).trim()
    yield* run(directory, 'keep the commit of a check', ['update-ref', 'refs/heads/check', commit])

    return commit
})

export const keepTrial = Effect.fnUntraced(function* (
    repository: string,
    trial: { readonly id: string; readonly directory: string; readonly commit: string | undefined },
) {
    const { id, directory, commit } = trial

    if (commit !== undefined) {
        yield* fetchCommit(repository, directory, commit, TRIAL_REFERENCES + id)
    }

    const transcripts = transcriptReferencePrefix + id
    const found = yield* git(directory, ['rev-parse', '--verify', '--quiet', transcripts])

    if (found.code === 0) {
        yield* fetchCommit(repository, directory, found.stdout.trim(), transcripts)
    }
})
