import { posix } from 'node:path'

const withParents = (path: string) => {
    const segments = path.split('/')

    return segments.map((_, index) => segments.slice(0, index + 1).join('/'))
}

// `**` skips names that start with a dot, so only `folder/` covers everything in a folder.
export const isPathMatch = (path: string, glob: string): boolean =>
    glob.endsWith('/')
        ? withParents(path).some((parent) => posix.matchesGlob(parent, glob.slice(0, -1)))
        : posix.matchesGlob(path, glob)
