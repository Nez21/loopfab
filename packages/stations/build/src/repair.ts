import type { CheckResult } from '@loopfab/attempt'

const TAIL_BYTES = 8 * 1024

const tail = (text: string) => {
    const bytes = Buffer.from(text, 'utf8')

    return bytes.length <= TAIL_BYTES ? text : bytes.subarray(-TAIL_BYTES).toString('utf8').replace(/^�+/u, '')
}

export const protectedNote = (globs: readonly string[]) =>
    globs.length === 0 ? [] : [`Do not add, delete or change files matching: ${globs.join(', ')}.`]

export const repairPrompt = (command: string, check: CheckResult, globs: readonly string[]) => {
    const result =
        check._tag === 'exited' ? `exited with code ${check.exitCode}` : `timed out after ${check.timeoutMs} ms`

    return [
        `The check \`${command}\` ${result} on your changes.`,
        'Fix the code so the check passes. Change existing tests only where the intended behaviour changed.',
        ...protectedNote(globs),
        '',
        'Last 8 KiB of stdout:',
        tail(check.stdout),
        '',
        'Last 8 KiB of stderr:',
        tail(check.stderr),
    ].join('\n')
}
