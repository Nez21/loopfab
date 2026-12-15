import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { matchesGlob } from 'node:path'

import { Effect } from 'effect'

import { KeyFailed, NoKeyFiles } from './errors.ts'

const MAX_LISTING_BYTES = 256 * 1024 * 1024
const ENTRY = /^\d{6} blob ([0-9a-f]+)\t/

const listTree = (repository: string, commit: string) =>
    Effect.callback<Buffer, KeyFailed>((resume) => {
        execFile(
            'git',
            ['-C', repository, 'ls-tree', '-r', '-z', '--full-tree', commit],
            {
                encoding: 'buffer',
                maxBuffer: MAX_LISTING_BYTES,
                env: { PATH: process.env['PATH'], GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
            },
            (error, stdout, stderr) => {
                resume(
                    error === null
                        ? Effect.succeed(stdout)
                        : Effect.fail(
                              new KeyFailed({ commit, message: stderr.toString('utf8').trim() || error.message }),
                          ),
                )
            },
        )
    })

// The dependency key of a commit: SHA-256 over the sorted `path NUL blob-id LF` lines of the files that match the
// key globs. Read from host git, never from a VM.
export const dependencyKey = Effect.fnUntraced(function* (
    repository: string,
    commit: string,
    globs: readonly string[],
) {
    const listing = yield* listTree(repository, commit)
    const lines: string[] = []

    for (const record of listing.toString('utf8').split('\0')) {
        const match = ENTRY.exec(record)
        const path = record.slice(record.indexOf('\t') + 1)

        if (match !== null && globs.some((glob) => matchesGlob(path, glob))) {
            lines.push(`${path}\0${match[1] ?? ''}\n`)
        }
    }

    if (lines.length === 0) {
        return yield* new NoKeyFiles({ commit, globs })
    }

    lines.sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))

    return createHash('sha256').update(lines.join('')).digest('hex')
})
