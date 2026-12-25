import { Benchmarks, BenchmarksError, benchmarksReferencePrefix } from '@loopfab/contracts'
import { Layer } from 'effect'

import { makeLog } from './log.ts'

export const makeGitBenchmarks = (repository: string): Layer.Layer<Benchmarks> => {
    const { append, read } = makeLog(repository, {
        name: 'benchmarks',
        prefix: benchmarksReferencePrefix,
        file: 'results.jsonl',
        fail: (failure) => new BenchmarksError(failure),
    })

    return Layer.succeed(Benchmarks, { append, read })
}
