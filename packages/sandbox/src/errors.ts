import { Data } from 'effect'

export class HostUnsupported extends Data.TaggedError('HostUnsupported')<{
    readonly reason: string
}> {}

export class InvalidSpec extends Data.TaggedError('InvalidSpec')<{
    readonly message: string
}> {}

export class CreateFailed extends Data.TaggedError('CreateFailed')<{
    readonly vm: string
    readonly message: string
}> {}

export class CommandTimeout extends Data.TaggedError('CommandTimeout')<{
    readonly vm: string
    readonly command: string
    readonly timeoutMs: number
    readonly stdout: string
    readonly stderr: string
}> {}

export class RuntimeFailure extends Data.TaggedError('RuntimeFailure')<{
    readonly vm: string
    readonly message: string
}> {}

export type ExportReason =
    | 'missing'
    | 'target-exists'
    | 'symlink'
    | 'special'
    | 'bad-name'
    | 'too-many-files'
    | 'file-too-large'
    | 'too-large'
    | 'too-deep'

export class ExportRejected extends Data.TaggedError('ExportRejected')<{
    readonly vm: string
    readonly path: string
    readonly reason: ExportReason
    readonly message: string
}> {}

export type WorkspaceStep = 'clone' | 'commit' | 'export'

export class WorkspaceError extends Data.TaggedError('WorkspaceError')<{
    readonly vm: string
    readonly step: WorkspaceStep
    readonly exitCode: number | undefined
    readonly stderr: string
    readonly message: string
}> {}
