import { randomBytes } from 'node:crypto'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

export const vmName = (label: string): string => {
    const bytes = randomBytes(8)
    let suffix = ''

    for (const byte of bytes) {
        suffix += ALPHABET[byte % 32]
    }

    return `${label}-${suffix}`
}
