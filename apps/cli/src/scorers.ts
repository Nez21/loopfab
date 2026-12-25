import { Effect, Schema } from 'effect'

import { decodeUtf8, listBaseFiles, readBaseFile, readFrontmatter, refusePath } from './base-files.ts'
import type { BaseFile } from './base-files.ts'
import { Text, describeIssues } from './config-fields.ts'
import { Refused } from './errors.ts'
import { AGENT_STAGES } from './instructions.ts'

export const SCORERS_FOLDER = '.loopfab/scorers'
export const MAX_SCORERS = 50
export const MAX_SCORER_BYTES = 16 * 1024
const MAX_NAME = 64
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const Fraction = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

const ScorerFields = Schema.Struct({
    description: Schema.optionalKey(Text),
    target: Schema.optionalKey(Schema.Literals(['change', ...AGENT_STAGES])),
    labels: Schema.Array(
        Schema.Struct({
            value: Schema.String.check(Schema.isPattern(/^(?=.*\S)[^\r\n]+$/)),
            score: Fraction,
            description: Schema.optionalKey(Text),
        }),
    ).check(Schema.isMinLength(2), Schema.isMaxLength(20)),
    passingScore: Fraction,
})
type ScorerFields = typeof ScorerFields.Type

export interface Scorer {
    readonly name: string
    readonly object: string
    readonly target: NonNullable<ScorerFields['target']>
    readonly labels: ScorerFields['labels']
    readonly passingScore: number
    readonly rubric: string
}

const labelProblem = ({ labels, passingScore }: ScorerFields) => {
    if (new Set(labels.map(({ value }) => value)).size < labels.length) {
        return 'every label needs its own value'
    }

    if (labels.every(({ score }) => score < passingScore)) {
        return 'no label scores at or above passingScore'
    }

    return labels.every(({ score }) => score >= passingScore) ? 'no label scores below passingScore' : undefined
}

const readScorer = Effect.fnUntraced(function* (repository: string, file: BaseFile) {
    const { path, object, size } = file
    const relative = path.slice(SCORERS_FOLDER.length + 1)

    if (relative.includes('/') || !relative.endsWith('.md')) {
        return yield* refusePath(path, `is not a scorer; use ${SCORERS_FOLDER}/<name>.md`)
    }

    const name = relative.slice(0, -'.md'.length)

    if (name.length > MAX_NAME || !NAME.test(name)) {
        return yield* refusePath(
            path,
            `a scorer name is lowercase letters, digits and single hyphens, at most ${MAX_NAME} characters`,
        )
    }

    if (size > MAX_SCORER_BYTES) {
        return yield* refusePath(path, `is larger than ${MAX_SCORER_BYTES} bytes`)
    }

    const { document, body } = yield* readFrontmatter(
        path,
        yield* decodeUtf8(path, yield* readBaseFile(repository, file)),
    )
    const value = yield* Effect.try({
        try: (): unknown => document.toJS({ maxAliasCount: 0 }),
        catch: () => new Refused({ reason: `${path}: aliases are not allowed` }),
    })
    const fields = yield* Schema.decodeUnknownEffect(ScorerFields, { onExcessProperty: 'error', errors: 'all' })(
        value,
    ).pipe(Effect.mapError((error) => new Refused({ reason: `${path}: ${describeIssues(error.issue)}` })))
    const problem = labelProblem(fields) ?? (body.trim() === '' ? 'the rubric is blank' : undefined)

    if (problem !== undefined) {
        return yield* refusePath(path, problem)
    }

    return {
        name,
        object,
        target: fields.target ?? 'change',
        labels: fields.labels,
        passingScore: fields.passingScore,
        rubric: body,
    } satisfies Scorer
})

export const loadScorers = Effect.fnUntraced(function* (repository: string, commit: string) {
    const files = yield* listBaseFiles(repository, commit, SCORERS_FOLDER)

    if (files.length > MAX_SCORERS) {
        return yield* refusePath(SCORERS_FOLDER, `holds more than ${MAX_SCORERS} scorers`)
    }

    const scorers = yield* Effect.forEach(files, (file) => readScorer(repository, file))

    return scorers.toSorted((left, right) => left.name.localeCompare(right.name, 'en'))
})
