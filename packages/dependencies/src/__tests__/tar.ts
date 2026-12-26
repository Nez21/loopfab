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

export interface RawEntry {
    readonly kind: string
    readonly name: string
    readonly data: Buffer
    readonly magic?: string
}

const BLOCK = 512

const rawHeader = ({ kind, name, data, magic = 'ustar  \0' }: RawEntry) => {
    const header = Buffer.alloc(BLOCK)
    header.write(name, 0)
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)
    header.write(' '.repeat(8), 148)
    header.write(kind, 156)
    header.write(magic, 257)
    const sum = header.reduce((total, byte) => total + byte, 0)
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)

    return header
}

export const rawEntry = (entry: RawEntry) =>
    Buffer.concat([rawHeader(entry), entry.data, Buffer.alloc((BLOCK - (entry.data.length % BLOCK)) % BLOCK)])

export const END = Buffer.alloc(2 * BLOCK)

export const writeTar = (context: TestContext, ...parts: readonly Buffer[]) => {
    const root = mkdtempSync(join(tmpdir(), 'loopfab-raw-tar-'))
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const archive = join(root, 'bundle.tar')
    writeFileSync(archive, Buffer.concat(parts))

    return archive
}

export const unpackTar = (archive: string) => {
    const target = join(dirname(archive), 'unpacked')
    mkdirSync(target)
    execFileSync('tar', ['-x', '-f', archive, '-C', target, '--no-same-owner'], { stdio: 'pipe' })

    return target
}
