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

const unreadable = (failure: { readonly operation: string; readonly detail?: string | undefined }) =>
    new Refused({ reason: `cannot read the build run: ${failure.detail ?? failure.operation}` })

export const builtScope = Effect.fnUntraced(function* (cwd: string, id: string) {
    if (!isWorkItemId(id)) {
        return yield* refuse(`${id} is not a valid work item id`)
    }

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

    const config = yield* loadConfig(repository, recorded.value.base)
    const instructions = yield* loadInstructions(repository, recorded.value.base)
    const skills = yield* loadSkills(repository, recorded.value.base)

    return { repository, base: recorded.value.base, head: head.stdout.trim(), config, instructions, skills }
})
