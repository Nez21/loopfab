import { Scores } from '@loopfab/contracts'
import { makeGitScores } from '@loopfab/state-gitref'
import { Context, Effect, Schema } from 'effect'
import type { Layer } from 'effect'

const ScoreEntry = Schema.Struct({
    scoredAt: Schema.String,
    scorer: Schema.String,
    target: Schema.String,
    version: Schema.String,
    model: Schema.String,
    base: Schema.String,
    commit: Schema.String,
    label: Schema.String,
    score: Schema.Number,
    passingScore: Schema.Number,
    reason: Schema.String,
})
export type ScoreEntry = typeof ScoreEntry.Type

export const decodeScore = Schema.decodeUnknownOption(Schema.fromJsonString(ScoreEntry), { onExcessProperty: 'error' })

export const isPassing = ({ score, passingScore }: Pick<ScoreEntry, 'score' | 'passingScore'>) => score >= passingScore

export const ScoreStore = Context.Reference<(repository: string) => Layer.Layer<Scores>>('@loopfab/cli/ScoreStore', {
    defaultValue: () => makeGitScores,
})

export const appendScore = (repository: string, id: string, entry: ScoreEntry) =>
    Effect.flatMap(ScoreStore, (store) =>
        Effect.gen(function* () {
            yield* (yield* Scores).append(id, JSON.stringify(entry))
        }).pipe(Effect.provide(store(repository))),
    )
