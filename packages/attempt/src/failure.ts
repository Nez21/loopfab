import { Schema } from 'effect'

export class StageFailure extends Schema.TaggedError<StageFailure>()('StageFailure', {
    phase: Schema.Literals(['input', 'scratch', 'capture', 'intake', 'check', 'publish', 'state']),
    operation: Schema.String,
    exitCode: Schema.optionalKey(Schema.Int),
    detail: Schema.optionalKey(Schema.String),
}) {}

export type Phase = StageFailure['phase']

const DETAIL_LIMIT = 2000
const UNSAFE_CONTROL = /[^\P{Cc}\n\t]/gu

export interface Diagnostics {
    readonly exitCode?: number | undefined
    readonly detail?: string | undefined
}

export const sanitizeDetail = (text: string) =>
    [...text.trimEnd()].slice(-DETAIL_LIMIT).join('').replaceAll(UNSAFE_CONTROL, '�')

export const stageFailure = (phase: Phase, operation: string, { exitCode, detail }: Diagnostics = {}) => {
    const sanitized = detail === undefined ? '' : sanitizeDetail(detail)

    return new StageFailure({
        phase,
        operation,
        ...(exitCode !== undefined && { exitCode }),
        ...(sanitized !== '' && { detail: sanitized }),
    })
}

interface SandboxFailure {
    readonly message: string
    readonly exitCode?: number | undefined
    readonly stderr?: string
}

export const fromSandbox =
    (phase: Phase, operation: string) =>
    ({ message, exitCode, stderr }: SandboxFailure) =>
        stageFailure(phase, operation, {
            exitCode,
            detail: stderr === undefined || stderr.trim() === '' ? message : `${message}\n${stderr}`,
        })

const nodeErrorDetail = (cause: unknown) => {
    if (!(cause instanceof Error)) {
        return
    }

    const { code, signal } = cause as Error & { readonly code?: unknown; readonly signal?: unknown }

    if (typeof signal === 'string') {
        return `terminated by ${signal}`
    }

    return typeof code === 'string' ? code : cause.name
}

export const fromNode = (phase: Phase, operation: string) => (cause: unknown) =>
    stageFailure(phase, operation, { detail: nodeErrorDetail(cause) })
