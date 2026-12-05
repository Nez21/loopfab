import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { BuildFailure, BuildOutcome, CheckResult } from '@loopfab/build'
import { Effect } from 'effect'

export type RunResult =
    | { readonly _tag: 'finished'; readonly outcome: BuildOutcome }
    | { readonly _tag: 'failed'; readonly failure: BuildFailure }

const json = (value: unknown) => `${JSON.stringify(value, undefined, 2)}\n`

const checkSummary = (check: CheckResult) =>
    check._tag === 'exited'
        ? {
              _tag: check._tag,
              exitCode: check.exitCode,
              stdoutTruncated: check.stdoutTruncated,
              stderrTruncated: check.stderrTruncated,
          }
        : { _tag: check._tag, timeoutMs: check.timeoutMs }

const files = (result: RunResult): Record<string, string> => {
    if (result._tag === 'failed') {
        const { phase, operation, exitCode, detail } = result.failure

        return { 'failure.json': json({ phase, operation, exitCode, detail }) }
    }

    const outcome = result.outcome

    if (!('check' in outcome)) {
        return { 'outcome.json': json(outcome) }
    }

    return {
        'outcome.json': json({ ...outcome, check: checkSummary(outcome.check) }),
        'check.stdout': outcome.check.stdout,
        'check.stderr': outcome.check.stderr,
    }
}

export const writeReport = (directory: string, result: RunResult) =>
    Effect.promise(async () => {
        await mkdir(directory, { recursive: true })

        const entries = Object.entries(files(result))

        for (const [name, content] of entries) {
            await writeFile(join(directory, name), content, { flag: 'wx' })
        }

        return directory
    })
