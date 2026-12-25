import { Telemetry, TelemetryError, telemetryReferencePrefix } from '@loopfab/contracts'
import type { TelemetryLog } from '@loopfab/contracts'
import { Effect, Layer } from 'effect'

import { git } from './git.ts'
import { makeLog } from './log.ts'

export const makeGitTelemetry = (repository: string): Layer.Layer<Telemetry> => {
    const { append, read, toFailure } = makeLog(repository, {
        name: 'telemetry',
        prefix: telemetryReferencePrefix,
        file: 'telemetry.jsonl',
        fail: (failure) => new TelemetryError(failure),
    })
    const list = git(repository, 'list-telemetry', undefined, [
        'for-each-ref',
        '--format=%(refname:lstrip=3) %(committerdate:unix)',
        telemetryReferencePrefix,
    ]).pipe(
        Effect.map((output) =>
            output
                .toString('utf8')
                .split('\n')
                .filter((line) => line !== '')
                .map((line): TelemetryLog => {
                    const [id = '', seconds = '0'] = line.split(' ', 2)

                    return { id, appendedAt: Number(seconds) * 1000 }
                }),
        ),
        Effect.mapError(toFailure),
    )

    return Layer.succeed(Telemetry, { append, read, list })
}
