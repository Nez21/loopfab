import { Effect } from 'effect'

import { git } from './git.ts'

const MAX_DIFF_BYTES = 1024 * 1024

const changedFiles = (output: Buffer) => {
    const parts = output.toString('utf8').split('\0')
    const files: { status: string; path: string }[] = []

    for (let index = 0; index + 1 < parts.length; index += 2) {
        files.push({ status: parts[index] ?? '', path: parts[index + 1] ?? '' })
    }

    return files
}

/**
The `diff.patch` and `files.json` a judge reads. A diff over 1 MiB is left out.
*/
export const changeInputs = Effect.fnUntraced(function* (
    source: string,
    operation: string,
    { base, head }: { readonly base: string; readonly head: string },
) {
    const diff = yield* git('check', source, `${operation}-diff`, ['diff', '--no-color', '--no-ext-diff', base, head])
    const isDiffOmitted = diff.length > MAX_DIFF_BYTES
    const names = yield* git('check', source, `${operation}-files`, [
        'diff',
        '--name-status',
        '--no-renames',
        '-z',
        base,
        head,
    ])

    return {
        isDiffOmitted,
        files: [
            ['diff.patch', isDiffOmitted ? '' : diff.toString('utf8')],
            ['files.json', JSON.stringify(changedFiles(names))],
        ] as const,
    }
})
