import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { posix } from 'node:path'

import { Effect } from 'effect'

import { BundleRefused } from './errors.ts'

const BLOCK = 512
const MAX_NAME_BYTES = 64 * 1024
const READ_BYTES = 1024 * 1024
const GNU_MAGIC = 'ustar  \0'

class Invalid extends Error {}

const text = (header: Buffer, start: number, length: number) => {
    const field = header.subarray(start, start + length)
    const end = field.indexOf(0)

    return field.subarray(0, end === -1 ? length : end).toString('utf8')
}

const number = (header: Buffer, start: number, length: number) => {
    const field = header.subarray(start, start + length)

    if (((field[0] ?? 0) & 0x80) !== 0) {
        return field.subarray(1).reduce((total, byte) => total * 256 + byte, (field[0] ?? 0) & 127)
    }

    const digits = text(header, start, length).trim()

    if (!/^[0-7]*$/.test(digits)) {
        throw new Invalid(`bad number field "${digits}"`)
    }

    return digits === '' ? 0 : Number.parseInt(digits, 8)
}

const isChecksumValid = (header: Buffer) => {
    let sum = 0

    for (let index = 0; index < BLOCK; index += 1) {
        sum += index >= 148 && index < 156 ? 32 : (header[index] ?? 0)
    }

    return sum === number(header, 148, 8)
}

const readAt = async (handle: FileHandle, offset: number, length: number) => {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, offset)

    if (bytesRead !== length) {
        throw new Invalid('truncated archive')
    }

    return buffer
}

const requireZeros = async (handle: FileHandle, start: number, size: number) => {
    for (let offset = start; offset < size; offset += READ_BYTES) {
        const chunk = await readAt(handle, offset, Math.min(READ_BYTES, size - offset))

        if (chunk.some((byte) => byte !== 0)) {
            throw new Invalid('data after the end marker')
        }
    }
}

const regularFiles = async (path: string) => {
    const handle = await open(path, 'r')

    try {
        const { size } = await handle.stat()
        const files: string[] = []
        let offset = 0
        let longName: string | undefined

        while (offset + BLOCK <= size) {
            const header = await readAt(handle, offset, BLOCK)

            if (header.every((byte) => byte === 0)) {
                if (longName !== undefined) {
                    throw new Invalid('long name without a file')
                }

                await requireZeros(handle, offset, size)

                return files
            }

            if (!isChecksumValid(header)) {
                throw new Invalid('bad header checksum')
            }

            if (header.subarray(257, 265).toString('latin1') !== GNU_MAGIC) {
                throw new Invalid('not a GNU tar header')
            }

            const kind = String.fromCodePoint(header[156] ?? 0)
            const dataBytes = number(header, 124, 12)
            const dataOffset = offset + BLOCK
            offset = dataOffset + Math.ceil(dataBytes / BLOCK) * BLOCK

            if (offset > size) {
                throw new Invalid('truncated archive')
            }

            if (kind === 'L') {
                if (dataBytes > MAX_NAME_BYTES) {
                    throw new Invalid('long name too large')
                }

                const data = await readAt(handle, dataOffset, dataBytes)
                longName = text(data, 0, dataBytes)
                continue
            }

            const name = longName ?? text(header, 0, 100)
            longName = undefined

            if (kind !== '0' || name.endsWith('/')) {
                throw new Invalid(`${name} is not a regular file`)
            }

            files.push(name)
        }

        throw new Invalid('archive has no end marker')
    } finally {
        await handle.close()
    }
}

const isUnder = (path: string, folder: string) => path.startsWith(`${folder.replace(/\/+$/, '')}/`)

export const checkBundle = (path: string, cache: readonly string[]) =>
    Effect.tryPromise({
        try: () => regularFiles(path),
        catch: (error) => new BundleRefused({ path, reason: error instanceof Invalid ? error.message : String(error) }),
    }).pipe(
        Effect.flatMap((files) => {
            for (const file of files) {
                const absolute = `/${file}`

                if (file.startsWith('/') || posix.normalize(absolute) !== absolute) {
                    return Effect.fail(new BundleRefused({ path, reason: `${file} is not a normalized relative path` }))
                }

                if (cache.every((folder) => !isUnder(absolute, folder))) {
                    return Effect.fail(
                        new BundleRefused({ path, reason: `${absolute} is outside ${cache.join(', ')}` }),
                    )
                }
            }

            return Effect.succeed(files.length)
        }),
    )
