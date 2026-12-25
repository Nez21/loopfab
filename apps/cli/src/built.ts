import { WorkItemId } from '@loopfab/contracts'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Effect, Option, Schema } from 'effect'

import { loadConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { loadInstructions } from './instructions.ts'
import { refuse, repositoryOf } from './preflight.ts'
import { loadSkills } from './skills.ts'
import { STAGES, branchOf } from './stage.ts'

const isWorkItemId = (value: string): boolean => Schema.is(WorkItemId)(value)

export const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot read the build run: ${failure.detail ?? failure.operation}` })

export const validWorkItemId = (id: string) =>
    isWorkItemId(id) ? Effect.void : refuse(`${id} is not a valid work item id`)

export const builtCommits = Effect.fnUntraced(function* (cwd: string, id: string) {
    yield* validWorkItemId(id)

    const repository = yield* repositoryOf(cwd)
    const recorded = yield* STAGES.build
        .load(id)
        .pipe(Effect.mapError(unreadable), Effect.provide(makeGitRunState(repository, 'build')))

    if (Option.isNone(recorded)) {
        return yield* refuse(`no build run recorded for ${id}`)
    }

    const branch = branchOf('build', id)
    const head = yield* git(repository, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch + '^{commit}'])

    if (head.code !== 0) {
        return yield* refuse(`${id} has no published build: ${branch} does not exist`)
    }

    return { repository, base: recorded.value.base, head: head.stdout.trim(), issue: recorded.value.issue }
})

export const builtScope = Effect.fnUntraced(function* (cwd: string, id: string) {
    const { repository, base, head } = yield* builtCommits(cwd, id)
    const config = yield* loadConfig(repository, base)
    const instructions = yield* loadInstructions(repository, base)
    const skills = yield* loadSkills(repository, base)

    return { repository, base, head, config, instructions, skills }
})
