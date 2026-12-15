import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { TestContext } from 'vitest'

export type Entry = { readonly path: string; readonly data: string } | { readonly path: string; readonly link: string }

export const makeTar = (context: TestContext, entries: readonly Entry[]) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-tar-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const tree = join(root, 'tree')

    for (const entry of entries) {
        const path = join(tree, entry.path)
        mkdirSync(dirname(path), { recursive: true })

        if ('data' in entry) {
            writeFileSync(path, entry.data)
        } else {
            symlinkSync(entry.link, path)
        }
    }

    const archive = join(root, 'bundle.tar')
    execFileSync('tar', [
        '--format=gnu',
        '--no-recursion',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '-cf',
        archive,
        '-C',
        tree,
        ...entries.map((entry) => entry.path),
    ])

    return archive
}

export const tarText = (archive: string) => readFileSync(archive, 'latin1')
