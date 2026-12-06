import type { StageFailure, BuildOutcome } from '@loopfab/build'

export type RunResult =
    | { readonly _tag: 'finished'; readonly outcome: BuildOutcome }
    | { readonly _tag: 'failed'; readonly failure: StageFailure }

export const exitCode = (result: RunResult): number => {
    if (result._tag === 'failed') {
        return 1
    }

    switch (result.outcome._tag) {
        case 'published': {
            return 0
        }

        case 'quota': {
            return 3
        }

        default: {
            return 4
        }
    }
}

export const summary = (result: RunResult): string => {
    if (result._tag === 'failed') {
        const { phase, operation } = result.failure

        return `build failed during ${phase} (${operation})`
    }

    return describeOutcome(result.outcome)
}

export const failureDetails = (failure: StageFailure): string[] => [
    `build failed during ${failure.phase} (${failure.operation})`,
    ...(failure.exitCode === undefined ? [] : [`exit code: ${failure.exitCode}`]),
    ...(failure.detail === undefined ? [] : [failure.detail]),
]

export const describeOutcome = (outcome: BuildOutcome): string => {
    const repairs = 'check' in outcome ? outcome.checks.length - 1 : outcome.checks.length
    const suffix = repairs > 0 ? ` after ${repairs} ${repairs === 1 ? 'repair' : 'repairs'}` : ''

    return `${disposition(outcome)}${suffix}`
}

const disposition = (outcome: BuildOutcome) => {
    switch (outcome._tag) {
        case 'published': {
            return `published ${outcome.branch} at ${outcome.commit}`
        }

        case 'agent-error': {
            return `agent-error: ${outcome.reason}`
        }

        case 'gate-changed': {
            return `gate-changed: ${outcome.path}`
        }

        case 'check-failed':

        case 'branch-conflict': {
            const check =
                outcome.check._tag === 'exited'
                    ? `check exited ${outcome.check.exitCode}`
                    : `check timed out after ${outcome.check.timeoutMs} ms`

            return `${outcome._tag}: ${check}`
        }

        default: {
            return outcome._tag
        }
    }
}
