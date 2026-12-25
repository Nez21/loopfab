import { Effect } from 'effect'

import { Refused } from './errors.ts'
import { gitBytes } from './git.ts'

const AGENT_STAGES = ['spec', 'build', 'review', 'verify'] as const
export type AgentStage = (typeof AGENT_STAGES)[number]

export type StageInstructions = Readonly<Partial<Record<AgentStage, string>>>

const INSTRUCTIONS_DIRECTORY = '.loopfab/stages'
export const MAX_INSTRUCTIONS_BYTES = 16 * 1024

const ENTRY = /^(\d{6}) (\w+) ([0-9a-f]+) +(\d+|-)\t(.*)$/s

const refuse = (path: string, reason: string) => Effect.fail(new Refused({ reason: `${path}: ${reason}` }))

const read = (repository: string, args: readonly string[]) =>
    gitBytes(repository, args).pipe(
        Effect.flatMap(({ code, stdout }) =>
            code === 0 ? Effect.succeed(stdout) : refuse(INSTRUCTIONS_DIRECTORY, 'cannot read the stage instructions'),
        ),
    )

const stageOf = (path: string) => AGENT_STAGES.find((stage) => path === `${INSTRUCTIONS_DIRECTORY}/${stage}.md`)

export const loadInstructions = Effect.fnUntraced(function* (repository: string, base: string) {
    const listed = yield* read(repository, [
        'ls-tree',
        '-r',
        '-l',
        '-z',
        '--full-tree',
        base,
        '--',
        INSTRUCTIONS_DIRECTORY,
    ])
    const lines = listed
        .toString('utf8')
        .split('\0')
        .filter((line) => line !== '')
    const instructions: Partial<Record<AgentStage, string>> = {}

    for (const line of lines) {
        const [, mode = '', type = '', object = '', size = '', path = ''] = ENTRY.exec(line) ?? []
        const stage = stageOf(path)

        if (stage === undefined) {
            return yield* refuse(
                path,
                `is not a stage instruction file; use ${AGENT_STAGES.map((name) => `${name}.md`).join(', ')}`,
            )
        }

        if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
            return yield* refuse(path, 'must be a regular file')
        }

        if (Number(size) > MAX_INSTRUCTIONS_BYTES) {
            return yield* refuse(path, `is larger than ${MAX_INSTRUCTIONS_BYTES} bytes`)
        }

        const bytes = yield* read(repository, ['cat-file', 'blob', object])
        const text = yield* Effect.try({
            try: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
            catch: () => new Refused({ reason: `${path}: is not UTF-8 text` }),
        })

        if (text.trim() === '') {
            return yield* refuse(path, 'is blank')
        }

        instructions[stage] = text
    }

    return instructions satisfies StageInstructions
})
