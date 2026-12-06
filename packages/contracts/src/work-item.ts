import { Effect, Schema } from 'effect'

export const WorkItemId = Schema.String.check(Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
const WorkItemBody = Schema.String.check(Schema.isPattern(/\S/))

export const WorkItem = Schema.ObjectKeyword.check(Schema.isPropertyNames(Schema.Literals(['id', 'body']))).pipe(
    Schema.decodeTo(Schema.Struct({ id: WorkItemId, body: WorkItemBody })),
)
export type WorkItem = typeof WorkItem.Type

export class WorkItemDecodeError extends Schema.TaggedError<WorkItemDecodeError>()('WorkItemDecodeError', {
    reason: Schema.Literals(['invalid-frontmatter', 'invalid-id', 'empty-body']),
}) {}

const decodeId = Schema.decodeUnknownEffect(WorkItemId)
const decodeBody = Schema.decodeUnknownEffect(WorkItemBody)

function filenameSlug(filename: string): string {
    return filename
        .replace(/\.md$/i, '')
        .replaceAll(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase()
        .replaceAll(/^-|-$/g, '')
}

function readFrontmatter(markdown: string): WorkItemDecodeError | { id?: string; body: string } {
    const opening = /^---(?:\r?\n|$)/.exec(markdown)

    if (!opening) {
        return { body: markdown }
    }

    let id: string | undefined

    for (let start = opening[0].length; start < markdown.length;) {
        const newline = markdown.indexOf('\n', start)
        const end = newline === -1 ? markdown.length : newline
        const next = newline === -1 ? end : end + 1
        const lineEnd = newline !== -1 && markdown[end - 1] === '\r' ? end - 1 : end
        const line = markdown.slice(start, lineEnd)

        if (line === '---') {
            return { id, body: markdown.slice(next) }
        }

        if (line.trim().length > 0) {
            if (id !== undefined || !line.startsWith('id:')) {
                return new WorkItemDecodeError({ reason: 'invalid-frontmatter' })
            }

            id = line.slice(3).trim()
        }

        start = next
    }

    return new WorkItemDecodeError({ reason: 'invalid-frontmatter' })
}

export const decodeWorkItem = Effect.fnUntraced(function* (
    filename: string,
    markdown: string,
): Effect.fn.Return<WorkItem, WorkItemDecodeError> {
    const document = readFrontmatter(markdown)

    if (document instanceof WorkItemDecodeError) {
        return yield* document
    }

    const id = yield* decodeId(document.id ?? filenameSlug(filename)).pipe(
        Effect.mapError(() => new WorkItemDecodeError({ reason: 'invalid-id' })),
    )
    const body = yield* decodeBody(document.body).pipe(
        Effect.mapError(() => new WorkItemDecodeError({ reason: 'empty-body' })),
    )

    return { id, body }
})
