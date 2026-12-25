import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { Effect } from 'effect'
import { parseDocument } from 'yaml'

import { decodeUtf8, listBaseFiles, readBaseFile, refusePath } from './base-files.ts'
import type { BaseFile } from './base-files.ts'
import { Refused } from './errors.ts'
import { AGENT_STAGES } from './instructions.ts'
import type { AgentStage } from './instructions.ts'

const SKILLS_FOLDER = '.loopfab/skills'
const SKILL_FILE = 'SKILL.md'
export const MAX_SKILL_FILES = 200
export const MAX_SKILLS_BYTES = 1024 * 1024
const MAX_NAME = 64
const MAX_DESCRIPTION = 1024

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FRONTMATTER = /^---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)/s

export interface SkillFile {
    readonly path: string
    readonly contents: Uint8Array
    readonly isExecutable: boolean
}

export type StageSkills = Readonly<Partial<Record<AgentStage, readonly SkillFile[]>>>

interface Skill {
    readonly stage: AgentStage | undefined
    readonly name: string
    readonly folder: string
    readonly files: BaseFile[]
}

const locate = Effect.fnUntraced(function* (path: string) {
    const parts = path.slice(SKILLS_FOLDER.length + 1).split('/')
    const [scope = ''] = parts
    const stage = AGENT_STAGES.find((name) => scope === `@${name}`)

    if (stage === undefined && scope.startsWith('@')) {
        return yield* refusePath(
            `${SKILLS_FOLDER}/${scope}`,
            `is not a stage; use ${AGENT_STAGES.map((name) => `@${name}`).join(', ')}`,
        )
    }

    const [name = '', ...rest] = stage === undefined ? parts : parts.slice(1)

    if (rest.length === 0) {
        return yield* refusePath(path, 'is outside a skill folder')
    }

    const folder = [SKILLS_FOLDER, ...(stage === undefined ? [] : [scope]), name].join('/')

    if (name.length > MAX_NAME || !NAME.test(name)) {
        return yield* refusePath(
            folder,
            `a skill name is lowercase letters, digits and single hyphens, at most ${MAX_NAME} characters`,
        )
    }

    // A crafted tree can hold these segments, and the files are written to the host.
    if (rest.some((segment) => segment === '.' || segment === '..')) {
        return yield* refusePath(path, 'leaves its skill folder')
    }

    return { stage, name, folder }
})

const checkSkillFile = Effect.fnUntraced(function* (path: string, name: string, bytes: Uint8Array) {
    const [, header] = FRONTMATTER.exec(yield* decodeUtf8(path, bytes)) ?? []

    if (header === undefined) {
        return yield* refusePath(path, 'needs YAML frontmatter between `---` lines')
    }

    const document = parseDocument(header, { uniqueKeys: true, merge: false, schema: 'core' })
    const [error] = document.errors

    if (error !== undefined) {
        return yield* refusePath(path, (error.message.split('\n', 1)[0] ?? '').replace(/:$/, ''))
    }

    if (document.get('name') !== name) {
        return yield* refusePath(path, `name must be the folder name, "${name}"`)
    }

    const description = document.get('description')

    if (typeof description !== 'string' || description.trim() === '' || description.length > MAX_DESCRIPTION) {
        return yield* refusePath(path, `description must be text of 1 to ${MAX_DESCRIPTION} characters`)
    }
})

const readSkill = Effect.fnUntraced(function* (repository: string, { name, folder, files }: Skill) {
    const read = yield* Effect.forEach(
        files,
        (file) =>
            readBaseFile(repository, file).pipe(
                Effect.map((contents): SkillFile => ({
                    path: `${name}${file.path.slice(folder.length)}`,
                    contents,
                    isExecutable: file.isExecutable,
                })),
            ),
        { concurrency: 8 },
    )
    const main = read.find(({ path }) => path === `${name}/${SKILL_FILE}`)

    if (main === undefined) {
        return yield* refusePath(folder, `has no ${SKILL_FILE}`)
    }

    yield* checkSkillFile(`${folder}/${SKILL_FILE}`, name, main.contents)

    return read
})

export const loadSkills = Effect.fnUntraced(function* (repository: string, base: string) {
    const files = yield* listBaseFiles(repository, base, SKILLS_FOLDER)
    const skills = new Map<string, Skill>()

    for (const file of files) {
        const { folder, ...located } = yield* locate(file.path)
        const skill = skills.get(folder) ?? { ...located, folder, files: [] }
        skill.files.push(file)
        skills.set(folder, skill)
    }

    if (files.length > MAX_SKILL_FILES) {
        return yield* refusePath(SKILLS_FOLDER, `holds more than ${MAX_SKILL_FILES} files`)
    }

    if (files.reduce((total, { size }) => total + size, 0) > MAX_SKILLS_BYTES) {
        return yield* refusePath(SKILLS_FOLDER, `holds more than ${MAX_SKILLS_BYTES} bytes`)
    }

    const shared = new Map<string, readonly SkillFile[]>()
    const scoped = new Map<AgentStage, Map<string, readonly SkillFile[]>>()

    for (const skill of skills.values()) {
        const target = skill.stage === undefined ? shared : (scoped.get(skill.stage) ?? new Map())
        target.set(skill.name, yield* readSkill(repository, skill))

        if (skill.stage !== undefined) {
            scoped.set(skill.stage, target)
        }
    }

    const stages: Partial<Record<AgentStage, readonly SkillFile[]>> = {}

    for (const stage of AGENT_STAGES) {
        const merged = new Map([...shared, ...(scoped.get(stage) ?? [])]).values().toArray().flat()

        if (merged.length > 0) {
            stages[stage] = merged
        }
    }

    return stages satisfies StageSkills
})

const cannotWrite = (cause: unknown) =>
    new Refused({ reason: `cannot write the skills: ${cause instanceof Error ? cause.message : String(cause)}` })

export const writeSkills = Effect.fnUntraced(function* (files: readonly SkillFile[]) {
    const directory = yield* Effect.acquireRelease(
        Effect.tryPromise({ try: () => mkdtemp(join(tmpdir(), 'loopfab-skills-')), catch: cannotWrite }),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
    )
    // Synchronous, so that an interruption cannot leave a write racing the removal.
    yield* Effect.try({
        try: () => {
            for (const { path, contents, isExecutable } of files) {
                const target = join(directory, path)
                mkdirSync(dirname(target), { recursive: true })
                writeFileSync(target, contents)
                chmodSync(target, isExecutable ? 0o755 : 0o644)
            }
        },
        catch: cannotWrite,
    })

    return directory
})
