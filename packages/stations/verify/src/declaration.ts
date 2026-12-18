import type { AcceptanceItem } from './plan.ts'

export const DECLARATION = '.loopfab-verify/not-testable.md'

export const PRESERVED = '.loopfab-verify/preserved.md'

export const DECLARATION_FILES: ReadonlySet<string> = new Set([DECLARATION, PRESERVED])

const REASON_LIMIT = 500
const LINE = /^- \[(sc:[\da-f]{8})\](?: (.*))?$/u

export type Declaration =
    | { readonly _tag: 'declared'; readonly reasons: ReadonlyMap<string, string> }
    | { readonly _tag: 'invalid'; readonly detail: string }

const NOTHING: ReadonlyMap<string, string> = new Map()

const invalid = (path: string, number: number, problem: string): Declaration => ({
    _tag: 'invalid',
    detail: `${path} line ${number} ${problem}`,
})

export const parseDeclaration = (
    text: string,
    items: readonly AcceptanceItem[],
    path = DECLARATION,
    excluded: ReadonlyMap<string, string> = NOTHING,
): Declaration => {
    const known = new Set(items.map((item) => item.id))
    const reasons = new Map<string, string>()

    for (const [index, raw] of text.split('\n').entries()) {
        const line = raw.trimEnd()

        if (line.trim() === '') {
            continue
        }

        const match = LINE.exec(line)
        const id = match?.[1] ?? ''
        const reason = match?.[2]?.trim() ?? ''

        if (match === null) {
            return invalid(path, index + 1, 'is not `- [sc:xxxxxxxx] reason`')
        }

        if (!known.has(id)) {
            return invalid(path, index + 1, `names ${id}, which is not a scenario of this change`)
        }

        if (excluded.has(id)) {
            return invalid(path, index + 1, `names ${id}, which is also declared in ${DECLARATION}`)
        }

        if (reasons.has(id)) {
            return invalid(path, index + 1, `names ${id} a second time`)
        }

        if (reason === '' || reason.length > REASON_LIMIT) {
            return invalid(path, index + 1, `needs a reason of 1 to ${REASON_LIMIT} characters`)
        }

        reasons.set(id, reason)
    }

    return { _tag: 'declared', reasons }
}
