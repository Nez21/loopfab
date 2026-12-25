import { Context, Schema } from 'effect'
import type { Effect, Option } from 'effect'

export class BenchmarksError extends Schema.TaggedError<BenchmarksError>()('benchmarks-error', {
    operation: Schema.String,
    id: Schema.optionalKey(Schema.String),
    detail: Schema.optionalKey(Schema.String),
}) {}

export const benchmarksReferencePrefix = 'refs/loopfab/benchmarks/'

export class Benchmarks extends Context.Service<
    Benchmarks,
    {
        readonly append: (suite: string, entry: string) => Effect.Effect<void, BenchmarksError>
        readonly read: (suite: string) => Effect.Effect<Option.Option<readonly string[]>, BenchmarksError>
    }
>()('@loopfab/contracts/Benchmarks') {}
