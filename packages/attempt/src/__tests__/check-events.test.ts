import { describe, expect, it } from '@effect/vitest'
import { EventReporter } from '@loopfab/contracts'
import type { RunEvent } from '@loopfab/contracts'
import { Effect } from 'effect'

import { reportCheck } from '../check.ts'
import type { CheckResult } from '../model.ts'

const SECRET = 'sk-check-secret'

const reported = (result: CheckResult) =>
    Effect.gen(function* () {
        const events: RunEvent[] = []

        yield* reportCheck('build', Effect.succeed(result), 'build-check').pipe(
            Effect.provideService(EventReporter, (_source, event) => Effect.sync(() => void events.push(event))),
        )

        return events
    })

describe('check events', () => {
    it.effect.each([
        {
            $name: 'an exited check',
            result: {
                _tag: 'exited',
                exitCode: 1,
                stdout: SECRET,
                stderr: SECRET,
                stdoutTruncated: false,
                stderrTruncated: false,
            },
            data: { name: 'build', outcome: 'failed', exitCode: 1, durationMs: 0 },
        },
        {
            $name: 'a timed-out check',
            result: { _tag: 'timed-out', timeoutMs: 10, stdout: SECRET, stderr: SECRET },
            data: { name: 'build', outcome: 'timed-out', durationMs: 0 },
        },
    ] as const)('leaves the output of $$name out of check.ended', ({ result, data }) =>
        Effect.gen(function* () {
            const events = yield* reported(result)

            expect(events.at(-1)).toEqual({ type: 'check.ended', data })
            expect(JSON.stringify(events)).not.toContain(SECRET)
        }),
    )
})
