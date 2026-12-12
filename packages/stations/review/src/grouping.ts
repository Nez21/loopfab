import { dirname } from 'node:path'

import type { FileDecision, ReviewGroup } from './model.ts'

export const BUNDLE_MIN_FILES = 4
export const BUNDLE_LINE_LIMIT = 200
export const GROUP_FILE_LIMIT = 10
export const GROUP_LINE_LIMIT = 800

export type Reviewed = Extract<FileDecision, { _tag: 'reviewed' }>

export const groupOf = (members: readonly Reviewed[]): ReviewGroup => ({
    files: members.map((member) => member.file.path),
    lines: members.reduce((total, member) => total + member.file.lines, 0),
    rules: [...new Set(members.flatMap((member) => member.rules))].toSorted((left, right) => left.localeCompare(right)),
})

const byDirectory = (reviewed: readonly Reviewed[]) => {
    const groups: Reviewed[][] = []
    let current: Reviewed[] = []
    let lines = 0

    for (const member of reviewed) {
        const previous = current.at(-1)
        const isFull = current.length === GROUP_FILE_LIMIT || lines + member.file.lines > GROUP_LINE_LIMIT
        const isOtherDirectory = previous !== undefined && dirname(previous.file.path) !== dirname(member.file.path)

        if (current.length > 0 && (isFull || isOtherDirectory)) {
            groups.push(current)
            current = []
            lines = 0
        }

        current.push(member)
        lines += member.file.lines
    }

    if (current.length > 0) {
        groups.push(current)
    }

    return groups
}

export const groupFiles = (decisions: readonly FileDecision[]): ReviewGroup[] => {
    const reviewed = decisions.filter((decision): decision is Reviewed => decision._tag === 'reviewed')

    if (reviewed.length === 0) {
        return []
    }

    if (reviewed.length < BUNDLE_MIN_FILES) {
        const bundle = groupOf(reviewed)

        return bundle.lines <= BUNDLE_LINE_LIMIT ? [bundle] : reviewed.map((member) => groupOf([member]))
    }

    return byDirectory(reviewed).map((members) => groupOf(members))
}

export const reviewedFiles = (decisions: readonly FileDecision[]) =>
    decisions.filter((decision): decision is Reviewed => decision._tag === 'reviewed')

export const acceptGroups = (
    decisions: readonly FileDecision[],
    proposed: readonly (readonly string[])[],
): ReviewGroup[] | undefined => {
    const reviewed = new Map(reviewedFiles(decisions).map((member) => [member.file.path, member]))
    const seen = new Set<string>()

    for (const files of proposed) {
        if (files.length === 0 || files.length > GROUP_FILE_LIMIT) {
            return undefined
        }

        for (const path of files) {
            if (!reviewed.has(path) || seen.has(path)) {
                return undefined
            }

            seen.add(path)
        }
    }

    if (seen.size !== reviewed.size) {
        return undefined
    }

    return proposed.map((files) => groupOf(files.flatMap((path) => reviewed.get(path) ?? [])))
}
