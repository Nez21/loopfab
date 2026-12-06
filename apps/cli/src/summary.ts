import type { BuildOutcome } from '@loopfab/build'

import type { RunResult } from './report.ts'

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

    const outcome = result.outcome
    const repairs = 'check' in outcome ? outcome.checks.length - 1 : outcome.checks.length
    const suffix = repairs > 0 ? ` after ${repairs} ${repairs === 1 ? 'repair' : 'repairs'}` : ''

    return `${describe(outcome)}${suffix}`
}

const describe = (outcome: BuildOutcome) => {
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
