import { Effect } from 'effect'
import { parseDocument } from 'yaml'
import type { Document } from 'yaml'

import { Refused } from './errors.ts'
import { gitBytes } from './git.ts'

export interface BaseFile {
    readonly path: string
    readonly object: string
    readonly size: number
    readonly isExecutable: boolean
}

const FRONTMATTER = /^---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)/s
const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+) +(\d+|-)\t(.*)$/s

export const refusePath = (path: string, reason: string) => Effect.fail(new Refused({ reason: `${path}: ${reason}` }))

const read = (repository: string, path: string, args: readonly string[]) =>
    gitBytes(repository, args).pipe(
        Effect.flatMap(({ code, stdout }) =>
            code === 0 ? Effect.succeed(stdout) : refusePath(path, 'cannot be read from its commit'),
        ),
    )

export const listBaseFiles = Effect.fnUntraced(function* (repository: string, base: string, directory: string) {
    const listed = yield* read(repository, directory, [
        'ls-tree',
        '-r',
        '-l',
        '-z',
        '--full-tree',
        base,
        '--',
        directory,
    ])
    const lines = listed
        .toString('utf8')
        .split('\0')
        .filter((line) => line !== '')
    const files: BaseFile[] = []

    for (const line of lines) {
        const [, mode = '', type = '', object = '', size = '', path = ''] = ENTRY.exec(line) ?? []

        if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
            return yield* refusePath(path, 'must be a regular file')
        }

        files.push({ path, object, size: Number(size), isExecutable: mode === '100755' })
    }

    return files
})

export const readBaseFile = (repository: string, { path, object }: BaseFile) =>
    read(repository, path, ['cat-file', 'blob', object])

export const decodeUtf8 = (path: string, bytes: Uint8Array) =>
    Effect.try({
        try: () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
        catch: () => new Refused({ reason: `${path}: is not UTF-8 text` }),
    })

export const parseYaml = (path: string, text: string) => {
    const document = parseDocument(text, { uniqueKeys: true, merge: false, schema: 'core' })
    const [error] = document.errors

    return error === undefined
        ? Effect.succeed(document)
        : refusePath(path, (error.message.split('\n', 1)[0] ?? '').replace(/:$/, ''))
}

export const yamlValue = (path: string, document: Document) =>
    Effect.try({
        try: (): unknown => document.toJS({ maxAliasCount: 0 }),
        catch: () => new Refused({ reason: `${path}: aliases are not allowed` }),
    })

export const readFrontmatter = Effect.fnUntraced(function* (path: string, text: string) {
    const [matched = '', header] = FRONTMATTER.exec(text) ?? []

    if (header === undefined) {
        return yield* refusePath(path, 'needs YAML frontmatter between `---` lines')
    }

    return { document: yield* parseYaml(path, header), body: text.slice(matched.length) }
})
