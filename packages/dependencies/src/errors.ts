import { Schema } from 'effect'

// No file at the commit matches `dependencies.key`.
export class NoKeyFiles extends Schema.TaggedError<NoKeyFiles>()('NoKeyFiles', {
    commit: Schema.String,
    globs: Schema.Array(Schema.String),
}) {}

// Host git could not list the commit's files.
export class KeyFailed extends Schema.TaggedError<KeyFailed>()('KeyFailed', {
    commit: Schema.String,
    message: Schema.String,
}) {}

// The fetch command exited nonzero or timed out. Output is bounded.
export class FetchFailed extends Schema.TaggedError<FetchFailed>()('FetchFailed', {
    command: Schema.String,
    exitCode: Schema.UndefinedOr(Schema.Int),
    timedOut: Schema.Boolean,
    stdout: Schema.String,
    stderr: Schema.String,
}) {}

// A bundle names something other than regular files under the cache folders, or is not a valid tar.
export class BundleRefused extends Schema.TaggedError<BundleRefused>()('BundleRefused', {
    path: Schema.String,
    reason: Schema.String,
}) {}

// The host could not read or write the delta cache.
export class CacheFailed extends Schema.TaggedError<CacheFailed>()('CacheFailed', {
    path: Schema.String,
    message: Schema.String,
}) {}

// Unpacking a delta inside a VM failed.
export class ApplyFailed extends Schema.TaggedError<ApplyFailed>()('ApplyFailed', {
    vm: Schema.String,
    exitCode: Schema.Int,
    stderr: Schema.String,
}) {}
