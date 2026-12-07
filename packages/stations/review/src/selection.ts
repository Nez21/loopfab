import { basename, matchesGlob } from 'node:path'

import type { ChangedFile, FileDecision, ReviewRule, SelectionSettings, SkipReason } from './model.ts'

export const MAX_REVIEWED_FILES = 200
export const DEFAULT_MAX_FILE_LINES = 1500

const SECRET_NAMES = [
    '.env',
    '.env.*',
    '*.pem',
    '*.key',
    '*.p12',
    '*.pfx',
    'id_rsa*',
    'id_dsa*',
    'id_ecdsa*',
    'id_ed25519*',
]

const LOCKFILES = new Set([
    'pnpm-lock.yaml',
    'package-lock.json',
    'npm-shrinkwrap.json',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
    'Cargo.lock',
    'go.sum',
    'poetry.lock',
    'uv.lock',
    'Pipfile.lock',
    'composer.lock',
    'Gemfile.lock',
    'flake.lock',
    'mix.lock',
    'pubspec.lock',
    'Podfile.lock',
    'packages.lock.json',
])

const REGULAR_MODES = new Set(['100644', '100755'])

const isMatchedByAny = (path: string, patterns: readonly string[]) =>
    patterns.some((pattern) => matchesGlob(path, pattern))

const isSecretPath = (path: string) => isMatchedByAny(basename(path), SECRET_NAMES)

const skipReason = (file: ChangedFile, settings: SelectionSettings): SkipReason | undefined => {
    if (file.status === 'deleted') {
        return 'deleted'
    }

    if (!REGULAR_MODES.has(file.mode)) {
        return 'not-a-file'
    }

    if (file.binary) {
        return 'binary'
    }

    if (isSecretPath(file.path)) {
        return 'secret'
    }

    const isIncluded = isMatchedByAny(file.path, settings.include)

    if (!isIncluded && isMatchedByAny(file.path, settings.exclude)) {
        return 'excluded'
    }

    if (!isIncluded && LOCKFILES.has(basename(file.path))) {
        return 'lockfile'
    }

    if (file.lines > settings.maxFileLines) {
        return 'too-large'
    }

    return undefined
}

const rulesFor = (path: string, rules: readonly ReviewRule[]) =>
    rules
        .filter((rule) => isMatchedByAny(path, rule.paths) && !isMatchedByAny(path, rule.exclude))
        .map((rule) => rule.id)

export const selectFiles = (
    files: readonly ChangedFile[],
    settings: SelectionSettings,
    rules: readonly ReviewRule[],
): FileDecision[] => {
    let reviewed = 0

    return files.map((file): FileDecision => {
        const reason = skipReason(file, settings)

        if (reason !== undefined) {
            return { _tag: 'skipped', file, reason }
        }

        if (reviewed === MAX_REVIEWED_FILES) {
            return { _tag: 'skipped', file, reason: 'over-limit' }
        }

        reviewed += 1

        return { _tag: 'reviewed', file, rules: rulesFor(file.path, rules) }
    })
}
