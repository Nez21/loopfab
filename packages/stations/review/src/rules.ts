import { git } from '@loopfab/attempt'
import { Effect, Schema, SchemaIssue } from 'effect'
import { parseDocument } from 'yaml'

import { Text } from './finding.ts'
import { LENSES, ReviewRefused } from './model.ts'
import type { ReviewRule } from './model.ts'

export const RULES_DIRECTORY = '.loopfab/review/rules'
export const MAX_RULES = 100
export const MAX_RULE_BYTES = 16 * 1024
const MAX_DESCRIPTION = 200

const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+) +(\d+|-)\t(.*)$/s
const FRONTMATTER = /^---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)(.*)$/s

const Glob = Schema.String.check(Schema.isMinLength(1))

const RuleFrontmatter = Schema.Struct({
    paths: Schema.Array(Glob).check(Schema.isMinLength(1)),
    exclude: Schema.optionalKey(Schema.Array(Glob)),
    tags: Schema.optionalKey(Schema.Array(Schema.Literals(LENSES)).check(Schema.isUnique())),
    description: Schema.optionalKey(Text(MAX_DESCRIPTION)),
})

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

const describeIssue = (issue: { readonly message: string; readonly path?: readonly unknown[] }) => {
    const keys = (issue.path ?? []).map((segment) =>
        String(typeof segment === 'object' && segment !== null && 'key' in segment ? segment.key : segment),
    )

    return keys.length === 0 ? issue.message : `${keys.join('.')}: ${issue.message}`
}

const refuse = (path: string, reason: string) => Effect.fail(new ReviewRefused({ reason: `${path}: ${reason}` }))

const decodeText = (path: string, bytes: Buffer) =>
    Effect.try({
        try: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        catch: () => new ReviewRefused({ reason: `${path}: is not UTF-8 text` }),
    })

const decodeRule = Effect.fnUntraced(function* (path: string, bytes: Buffer) {
    const text = yield* decodeText(path, bytes)
    const [, header = '', body = ''] = FRONTMATTER.exec(text) ?? []

    if (header === '' && body === '') {
        return yield* refuse(path, 'needs YAML frontmatter between `---` lines')
    }

    const document = parseDocument(header, { uniqueKeys: true, merge: false, schema: 'core' })
    const [error] = document.errors

    if (error !== undefined) {
        return yield* refuse(path, (error.message.split('\n', 1)[0] ?? '').replace(/:$/, ''))
    }

    const value = yield* Effect.try({
        try: (): unknown => document.toJS({ maxAliasCount: 0 }),
        catch: () => new ReviewRefused({ reason: `${path}: aliases are not allowed` }),
    })
    const frontmatter = yield* Schema.decodeUnknownEffect(RuleFrontmatter, {
        onExcessProperty: 'error',
        errors: 'all',
    })(value).pipe(
        Effect.mapError(
            (cause) =>
                new ReviewRefused({
                    reason: `${path}: ${formatIssues(cause.issue).issues.map(describeIssue).join('; ')}`,
                }),
        ),
    )
    const rule = body.trim()

    if (rule === '') {
        return yield* refuse(path, 'has no rule text')
    }

    return {
        id: path.slice(RULES_DIRECTORY.length + 1, -'.md'.length),
        path,
        paths: frontmatter.paths,
        exclude: frontmatter.exclude ?? [],
        tags: frontmatter.tags ?? [],
        ...(frontmatter.description !== undefined && { description: frontmatter.description }),
        text: rule,
    } satisfies ReviewRule
})

interface RuleEntry {
    readonly path: string
    readonly object: string
}

const listRules = Effect.fnUntraced(function* (repository: string, base: string) {
    const output = yield* git('input', repository, 'list-rules', [
        'ls-tree',
        '-r',
        '-l',
        '-z',
        '--full-tree',
        base,
        '--',
        RULES_DIRECTORY,
    ])
    const entries: RuleEntry[] = []

    for (const line of output.toString('utf8').split('\0')) {
        const [, mode = '', type = '', object = '', size = '', path = ''] = ENTRY.exec(line) ?? []

        if (!path.endsWith('.md')) {
            continue
        }

        if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
            return yield* refuse(path, 'must be a regular file')
        }

        if (Number(size) > MAX_RULE_BYTES) {
            return yield* refuse(path, `is larger than ${MAX_RULE_BYTES} bytes`)
        }

        entries.push({ path, object })
    }

    if (entries.length > MAX_RULES) {
        return yield* Effect.fail(
            new ReviewRefused({ reason: `${RULES_DIRECTORY}: holds more than ${MAX_RULES} rules` }),
        )
    }

    return entries
})

const readBlobs = Effect.fnUntraced(function* (repository: string, objects: readonly string[]) {
    const output = yield* git('input', repository, 'read-rules', ['cat-file', '--batch'], {
        input: Buffer.from(objects.map((object) => `${object}\n`).join('')),
    })
    const blobs: Buffer[] = []
    let offset = 0

    for (const _ of objects) {
        const newline = output.indexOf('\n', offset)
        const size = Number(output.subarray(offset, newline).toString('utf8').split(' ', 3)[2])
        blobs.push(output.subarray(newline + 1, newline + 1 + size))
        offset = newline + 1 + size + 1
    }

    return blobs
})

export const loadRules = Effect.fnUntraced(function* (repository: string, base: string) {
    const entries = yield* listRules(repository, base)

    if (entries.length === 0) {
        return []
    }

    const blobs = yield* readBlobs(
        repository,
        entries.map((entry) => entry.object),
    )

    return yield* Effect.forEach(entries, (entry, index) => decodeRule(entry.path, blobs[index] ?? Buffer.alloc(0)))
})
