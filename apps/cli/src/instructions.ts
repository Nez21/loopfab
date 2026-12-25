import { Effect } from 'effect'

import { decodeUtf8, listBaseFiles, readBaseFile, refusePath } from './base-files.ts'

export const AGENT_STAGES = ['spec', 'build', 'review', 'verify'] as const
export type AgentStage = (typeof AGENT_STAGES)[number]

export type StageInstructions = Readonly<Partial<Record<AgentStage, string>>>

const INSTRUCTIONS_DIRECTORY = '.loopfab/stages'
export const MAX_INSTRUCTIONS_BYTES = 16 * 1024

const stageOf = (path: string) => AGENT_STAGES.find((stage) => path === `${INSTRUCTIONS_DIRECTORY}/${stage}.md`)

export const loadInstructions = Effect.fnUntraced(function* (repository: string, base: string) {
    const files = yield* listBaseFiles(repository, base, INSTRUCTIONS_DIRECTORY)
    const instructions: Partial<Record<AgentStage, string>> = {}

    for (const file of files) {
        const { path } = file
        const stage = stageOf(path)

        if (stage === undefined) {
            return yield* refusePath(
                path,
                `is not a stage instruction file; use ${AGENT_STAGES.map((name) => `${name}.md`).join(', ')}`,
            )
        }

        if (file.size > MAX_INSTRUCTIONS_BYTES) {
            return yield* refusePath(path, `is larger than ${MAX_INSTRUCTIONS_BYTES} bytes`)
        }

        const text = yield* decodeUtf8(path, yield* readBaseFile(repository, file))

        if (text.trim() === '') {
            return yield* refusePath(path, 'is blank')
        }

        instructions[stage] = text
    }

    return instructions satisfies StageInstructions
})
