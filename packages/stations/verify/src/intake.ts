import { basename, matchesGlob } from 'node:path'

import { git } from '@loopfab/attempt'
import { Effect } from 'effect'

import { DECLARATION, DECLARATION_FILES, PRESERVED } from './declaration.ts'
import type { AcceptanceFile } from './model.ts'

const REGULAR = new Set(['100644', '100755'])
const CONFIG_NAMES = new Set(['conftest.py', 'package.json', 'pytest.ini', 'tox.ini'])

const isRunnerConfig = (path: string) => {
    const name = basename(path)

    return name.startsWith('.') || CONFIG_NAMES.has(name) || name.includes('.config.')
}

type Rejected = { readonly _tag: 'rejected'; readonly path: string; readonly detail: string }

export type Additions =
    | Rejected
    | {
          readonly _tag: 'accepted'
          readonly files: readonly AcceptanceFile[]
          readonly declarationBlob?: string
          readonly preservedBlob?: string
      }

const RAW_ENTRY = /^:(\d{6}) (\d{6}) [\da-f]+ ([\da-f]+) ([A-Z])\d*$/

export const parseRaw = (output: string) => {
    const parts = output.split('\0')
    const entries: { readonly mode: string; readonly blob: string; readonly status: string; readonly path: string }[] =
        []

    for (let index = 0; index + 1 < parts.length; index += 2) {
        const match = RAW_ENTRY.exec(parts[index] ?? '')

        if (match === null) {
            return
        }

        entries.push({
            mode: match[2] ?? '',
            blob: match[3] ?? '',
            status: match[4] ?? '',
            path: parts[index + 1] ?? '',
        })
    }

    return entries
}

const UNSAFE_PATH = /[\s"#$&'()*;<>?[\\\]`{|}~]/

export const checkAdditions = (
    entries: NonNullable<ReturnType<typeof parseRaw>>,
    patterns: readonly string[],
): Additions => {
    for (const entry of entries) {
        if (entry.status !== 'A') {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} is not a new file` }
        }

        if (!REGULAR.has(entry.mode)) {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} is not a regular file` }
        }

        if (DECLARATION_FILES.has(entry.path)) {
            continue
        }

        if (patterns.every((pattern) => !matchesGlob(entry.path, pattern))) {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} is outside the acceptance paths` }
        }

        if (entry.path.startsWith('-')) {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} starts with "-"` }
        }

        if (UNSAFE_PATH.test(entry.path)) {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} has whitespace or shell characters` }
        }

        if (isRunnerConfig(entry.path)) {
            return { _tag: 'rejected', path: entry.path, detail: `${entry.path} is runner configuration` }
        }
    }

    const declaration = entries.find((entry) => entry.path === DECLARATION)
    const preserved = entries.find((entry) => entry.path === PRESERVED)

    return entries.length === 0
        ? { _tag: 'rejected', path: '', detail: 'no test files were added' }
        : {
              _tag: 'accepted',
              files: entries
                  .filter((entry) => !DECLARATION_FILES.has(entry.path))
                  .map(({ path, mode, blob }) => ({ path, mode, blob })),
              ...(declaration !== undefined && { declarationBlob: declaration.blob }),
              ...(preserved !== undefined && { preservedBlob: preserved.blob }),
          }
}

const readBlob = (source: string, blob: string | undefined) =>
    blob === undefined
        ? Effect.void
        : git('intake', source, 'read-declaration', ['cat-file', 'blob', blob]).pipe(
              Effect.map((output) => output.toString('utf8')),
          )

export const intakeCandidate = Effect.fnUntraced(function* (
    source: string,
    head: string,
    commit: string,
    patterns: readonly string[],
) {
    const output = yield* git('intake', source, 'diff-candidate', [
        'diff',
        '--raw',
        '-z',
        '--no-renames',
        '--no-abbrev',
        head,
        commit,
    ])
    const entries = parseRaw(output.toString('utf8'))

    if (entries === undefined) {
        return { _tag: 'rejected', path: '', detail: 'the change could not be read' } satisfies Rejected
    }

    const additions = checkAdditions(entries, patterns)

    if (additions._tag === 'rejected') {
        return additions
    }

    const declaration = yield* readBlob(source, additions.declarationBlob)
    const preserved = yield* readBlob(source, additions.preservedBlob)

    return { _tag: 'accepted' as const, files: additions.files, declaration, preserved }
})
