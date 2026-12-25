import { Scores, ScoresError, scoresReferencePrefix } from '@loopfab/contracts'
import { Layer } from 'effect'

import { makeLog } from './log.ts'

export const makeGitScores = (repository: string): Layer.Layer<Scores> => {
    const { append, read } = makeLog(repository, {
        name: 'scores',
        prefix: scoresReferencePrefix,
        file: 'scores.jsonl',
        fail: (failure) => new ScoresError(failure),
    })

    return Layer.succeed(Scores, { append, read })
}
