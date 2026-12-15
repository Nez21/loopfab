import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { posix } from 'node:path'

import { Effect } from 'effect'

import { BundleRefused } from './errors.ts'

const BLOCK = 512
const MAX_NAME_BYTES = 64 * 1024

class Invalid extends Error {}

const text = (header: Buffer, start: number, length: number) => {
    const field = header.subarray(start, start + length)
    const end = field.indexOf(0)

    return field.subarray(0, end === -1 ? length : end).toString('utf8')
}

const number = (header: Buffer, start: number, length: number) => {
    const field = header.subarray(start, start + length)

    // GNU base-256 for values that do not fit in octal.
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

const paxPath = (data: string) => {
    let path: string | undefined
    let rest = data

    while (rest.length > 0) {
        const space = rest.indexOf(' ')
        const length = Math.trunc(Number(rest.slice(0, space)))

        if (space <= 0 || !Number.isSafeInteger(length) || length <= space) {
            throw new Invalid('bad pax record')
        }

        const record = rest.slice(space + 1, length - 1)
        const equals = record.indexOf('=')

        if (record.slice(0, equals) === 'path') {
            path = record.slice(equals + 1)
        }

        rest = rest.slice(length)
    }

    return path
}

const readAt = async (handle: FileHandle, offset: number, length: number) => {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, offset)

    if (bytesRead !== length) {
        throw new Invalid('truncated archive')
    }

    return buffer
}

// Lists the regular-file paths of a tar archive, refusing every other entry kind.
const regularFiles = async (path: string) => {
    const handle = await open(path, 'r')

    try {
        const { size } = await handle.stat()
        const files: string[] = []
        let offset = 0
        let override: string | undefined

        while (offset + BLOCK <= size) {
            const header = await readAt(handle, offset, BLOCK)

            if (header.every((byte) => byte === 0)) {
                return files
            }

            if (!isChecksumValid(header)) {
                throw new Invalid('bad header checksum')
            }

            const kind = String.fromCodePoint(header[156] ?? 0)
            const dataBytes = number(header, 124, 12)
            const dataOffset = offset + BLOCK
            offset = dataOffset + Math.ceil(dataBytes / BLOCK) * BLOCK

            if (kind === 'L' || kind === 'x') {
                if (dataBytes > MAX_NAME_BYTES) {
                    throw new Invalid('extended header too large')
                }

                const raw = await readAt(handle, dataOffset, dataBytes)
                const data = raw.toString('utf8')
                override = kind === 'L' ? data.replace(/\0+$/, '') : (paxPath(data) ?? override)
                continue
            }

            const prefix = header.subarray(257, 262).toString('latin1') === 'ustar' ? text(header, 345, 155) : ''
            const name = override ?? (prefix === '' ? text(header, 0, 100) : `${prefix}/${text(header, 0, 100)}`)
            override = undefined

            if (kind !== '0' && kind !== '\0') {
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

// Refuses a bundle unless every entry is a regular file whose absolute path lies under one of the cache folders.
// Entries are stored relative to `/`, as `tar` writes absolute paths.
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
