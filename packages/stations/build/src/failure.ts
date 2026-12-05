import { BuildFailure } from './model.ts'

const DETAIL_LIMIT = 2000
const UNSAFE_CONTROL = /[^\P{Cc}\n\t]/gu

export interface Diagnostics {
    readonly exitCode?: number | undefined
    readonly detail?: string | undefined
}

export const sanitizeDetail = (text: string) =>
    [...text.trimEnd()].slice(-DETAIL_LIMIT).join('').replaceAll(UNSAFE_CONTROL, '�')

export const buildFailure = (
    phase: BuildFailure['phase'],
    operation: string,
    { exitCode, detail }: Diagnostics = {},
) => {
    const sanitized = detail === undefined ? '' : sanitizeDetail(detail)

    return new BuildFailure({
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
    (phase: BuildFailure['phase'], operation: string) =>
    ({ message, exitCode, stderr }: SandboxFailure) =>
        buildFailure(phase, operation, {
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

export const fromNode = (phase: BuildFailure['phase'], operation: string) => (cause: unknown) =>
    buildFailure(phase, operation, { detail: nodeErrorDetail(cause) })
