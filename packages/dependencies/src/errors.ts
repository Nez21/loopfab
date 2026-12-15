import { Schema } from 'effect'

export class NoKeyFiles extends Schema.TaggedError<NoKeyFiles>()('NoKeyFiles', {
    commit: Schema.String,
    globs: Schema.Array(Schema.String),
}) {}

export class KeyFailed extends Schema.TaggedError<KeyFailed>()('KeyFailed', {
    commit: Schema.String,
    message: Schema.String,
}) {}

export class FetchFailed extends Schema.TaggedError<FetchFailed>()('FetchFailed', {
    command: Schema.String,
    exitCode: Schema.UndefinedOr(Schema.Int),
    timedOut: Schema.Boolean,
    stdout: Schema.String,
    stderr: Schema.String,
}) {}

export class BundleRefused extends Schema.TaggedError<BundleRefused>()('BundleRefused', {
    path: Schema.String,
    reason: Schema.String,
}) {}

export class CacheFailed extends Schema.TaggedError<CacheFailed>()('CacheFailed', {
    path: Schema.String,
    message: Schema.String,
}) {}

export class ApplyFailed extends Schema.TaggedError<ApplyFailed>()('ApplyFailed', {
    vm: Schema.String,
    exitCode: Schema.Int,
    stderr: Schema.String,
}) {}
