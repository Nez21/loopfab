import { Effect } from 'effect'

import { ensureDelta } from './delta.ts'
import type { DependencySettings } from './delta.ts'
import { dependencyKey } from './key.ts'

export interface DependencyInput {
    readonly settings: DependencySettings
    readonly root: string
}

// `ready` holds the delta to mount and apply. `failed` is a refusal the candidate can fix: the fetch command failed,
// no file matches the key, or the fetch wrote something other than regular files under the cache folders.
export type PreparedDependencies =
    | { readonly _tag: 'ready'; readonly delta: string; readonly fetched: boolean }
    | {
          readonly _tag: 'failed'
          readonly command: string
          readonly timedOut: boolean
          readonly exitCode: number
          readonly stdout: string
          readonly stderr: string
      }

const refused = (command: string, stderr: string): PreparedDependencies => ({
    _tag: 'failed',
    command,
    timedOut: false,
    exitCode: 1,
    stdout: '',
    stderr,
})

// Gets the delta for `commit` and `image`, fetching it when it is not cached.
export const prepareDependencies = (input: DependencyInput, image: string, source: string, commit: string) => {
    const { settings } = input
    const { command } = settings.fetch

    return Effect.gen(function* () {
        const key = yield* dependencyKey(source, commit, settings.key)
        const delta = yield* ensureDelta({ settings, image, source, commit, key, root: input.root })

        return { _tag: 'ready', delta: delta.path, fetched: delta.fetched } as PreparedDependencies
    }).pipe(
        Effect.catchTags({
            FetchFailed: (failure) =>
                Effect.succeed<PreparedDependencies>({
                    _tag: 'failed',
                    command,
                    timedOut: failure.timedOut,
                    exitCode: failure.exitCode ?? 1,
                    stdout: failure.stdout,
                    stderr: failure.stderr,
                }),
            NoKeyFiles: (failure) =>
                Effect.succeed(refused(command, `no file matches dependencies.key: ${failure.globs.join(', ')}`)),
            BundleRefused: (failure) =>
                Effect.succeed(refused(command, `the fetch left ${failure.path} in a cache folder: ${failure.reason}`)),
        }),
    )
}
