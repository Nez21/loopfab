import { Schema } from 'effect'

export const Text = (maxLength: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(maxLength))

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export const CATEGORIES = [
    'bug',
    'security',
    'performance',
    'maintainability',
    'test',
    'style',
    'documentation',
    'other',
] as const
const CONFIDENCES = ['high', 'medium', 'low'] as const
export const MAX_REPORT_FINDINGS = 20

const OUT_OF_SCOPE: ReadonlySet<string> = new Set(['style', 'documentation'])

const RuleCitation = Schema.Struct({
    id: Text(200),
    quote: Text(4000),
})

export const ReportedFinding = Schema.Struct({
    path: Text(4096),
    code: Text(8000),
    severity: Schema.Literals(SEVERITIES),
    category: Schema.Literals(CATEGORIES),
    confidence: Schema.Literals(CONFIDENCES),
    rule: Schema.optionalKey(RuleCitation),
    message: Text(4000),
    suggestion: Schema.optionalKey(Text(8000)),
})
export type ReportedFinding = typeof ReportedFinding.Type

export const Report = Schema.Struct({
    findings: Schema.Array(ReportedFinding).check(Schema.isMaxLength(MAX_REPORT_FINDINGS)),
})

export const Finding = Schema.Struct({
    ...ReportedFinding.fields,
    confidence: Schema.optionalKey(Schema.Literals(CONFIDENCES)),
    startLine: Schema.Int,
    endLine: Schema.Int,
})
export type Finding = typeof Finding.Type

export interface LineRange {
    readonly start: number
    readonly end: number
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/

export const addedRanges = (diff: string): LineRange[] =>
    diff.split('\n').flatMap((line) => {
        const [, start = '', count = '1'] = HUNK.exec(line) ?? []

        if (start === '' || Number(count) === 0) {
            return []
        }

        return { start: Number(start), end: Number(start) + Number(count) - 1 }
    })

const quoteLines = (code: string) => {
    const lines = code.split(/\r?\n/).map((line) => line.trim())
    const first = lines.findIndex((line) => line !== '')
    const last = lines.findLastIndex((line) => line !== '')

    return first === -1 ? [] : lines.slice(first, last + 1)
}

const isOverlapping = (left: LineRange, right: LineRange) => left.start <= right.end && right.start <= left.end

export const anchorQuote = (contents: string, code: string, changed: readonly LineRange[]): LineRange | undefined => {
    const quote = quoteLines(code)

    if (quote.length === 0) {
        return undefined
    }

    const lines = contents.split(/\r?\n/).map((line) => line.trim())

    for (let index = 0; index + quote.length <= lines.length; index++) {
        const range = { start: index + 1, end: index + quote.length }

        if (
            quote.every((line, offset) => lines[index + offset] === line) &&
            changed.some((added) => isOverlapping(added, range))
        ) {
            return range
        }
    }

    return undefined
}

export const locateQuote = (contents: string, code: string) =>
    anchorQuote(contents, code, [{ start: 1, end: Infinity }])

export const checkCitation = (
    finding: ReportedFinding,
    rules: readonly { readonly id: string; readonly text: string }[],
): ReportedFinding => {
    const { rule, ...uncited } = finding

    if (rule === undefined) {
        return finding
    }

    const text = rules.find((candidate) => candidate.id === rule.id)?.text

    return text !== undefined && locateQuote(text, rule.quote) !== undefined ? finding : uncited
}

export const isOutOfScope = (finding: ReportedFinding) =>
    OUT_OF_SCOPE.has(finding.category) && finding.rule === undefined

export const isDuplicate = (finding: Finding, kept: readonly Finding[]) =>
    kept.some(
        (other) =>
            other.path === finding.path &&
            other.category === finding.category &&
            isOverlapping(
                { start: other.startLine, end: other.endLine },
                { start: finding.startLine, end: finding.endLine },
            ),
    )

const SEVERITY_ORDER = Object.fromEntries(SEVERITIES.map((severity, index) => [severity, index]))

export const sortFindings = (findings: readonly Finding[]) =>
    findings.toSorted(
        (left, right) =>
            (SEVERITY_ORDER[left.severity] ?? 0) - (SEVERITY_ORDER[right.severity] ?? 0) ||
            left.path.localeCompare(right.path, 'en') ||
            left.startLine - right.startLine,
    )
