import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { runBuild } from '@loopfab/build'
import { Quota } from '@loopfab/contracts'
import { makeAgentFake } from '@loopfab/contracts/testing'
import { Sandbox } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Stream } from 'effect'
import { Command } from 'effect/cli'

import { makeCli } from '../command.ts'
import { streamOutput } from '../output.ts'

export const pipedBuildFixture = fileURLToPath(import.meta.url)

const fixture = (base: string, candidate: string, bundle: Uint8Array, awaitConsumer: Effect.Effect<void>) => {
    const sandbox = makeSandboxFake({
        scripts: [
            {
                argv: ['git'],
                reply: ({ args = [] }) => ({ stdout: args.includes('log') ? base : candidate }),
            },
            { argv: ['rm'], reply: {} },
            { argv: ['true'], reply: {} },
            { argv: ['sh'], reply: {} },
        ],
    })
    let turns = 0

    return makeCli(
        {
            spec: () => Effect.die('unexpected spec'),
            archive: () => Effect.die('unexpected archive'),
            script: () => Effect.die('unexpected script'),
            score: () => Effect.die('unexpected score'),
            verify: () => Effect.die('unexpected verify'),
            review: () => Effect.die('unexpected review'),
            ask: Option.none(),
            build: (input) =>
                runBuild({
                    ...input,
                    bindAgent: () =>
                        makeAgentFake((_, transcript) =>
                            Effect.gen(function* () {
                                if (++turns === 2) {
                                    return yield* new Quota()
                                }

                                yield* (
                                    transcript?.({
                                        type: 'agent.message',
                                        data: { itemId: 'fixture', text: 'Working\nnow' },
                                    }) ?? Effect.void
                                )
                                yield* awaitConsumer
                            }),
                        ),
                }).pipe(Effect.tap(() => awaitConsumer)),
        },
        streamOutput(process.stdout, process.stderr),
    ).pipe(
        Command.run({ version: '0.0.0' }),
        Effect.provide(
            Layer.merge(
                NodeServices.layer,
                Layer.succeed(Sandbox, {
                    ...sandbox.service,
                    create: (spec) =>
                        sandbox.service.create(spec).pipe(
                            Effect.map((vm) => ({
                                ...vm,
                                exec: (command) =>
                                    spec.label === 'build-check' && command.cmd === 'sh'
                                        ? awaitConsumer.pipe(
                                              Effect.as({
                                                  exitCode: 1,
                                                  stdout: 'fixture failure',
                                                  stderr: '',
                                                  stdoutTruncated: false,
                                                  stderrTruncated: false,
                                              }),
                                          )
                                        : vm.exec(command),
                                listDirectory: (path) =>
                                    path === '/tmp/loopfab'
                                        ? Effect.succeed([
                                              { name: 'candidate.bundle', size: bundle.length, kind: 'file' },
                                          ])
                                        : vm.listDirectory(path),
                                readFile: (path) =>
                                    path === '/tmp/loopfab/candidate.bundle' ? Stream.make(bundle) : vm.readFile(path),
                            })),
                        ),
                }),
            ),
        ),
    )
}

if (import.meta.main) {
    const { LOOPFAB_FIXTURE_BASE, LOOPFAB_FIXTURE_COMMIT, LOOPFAB_FIXTURE_BUNDLE } = process.env
    const input = createInterface({ input: process.stdin })
    const lines = input[Symbol.asyncIterator]()
    const awaitConsumer = Effect.promise(async () => {
        const next = await lines.next()

        if (next.done) {
            throw new Error('consumer closed stdin')
        }
    })
    fixture(LOOPFAB_FIXTURE_BASE!, LOOPFAB_FIXTURE_COMMIT!, readFileSync(LOOPFAB_FIXTURE_BUNDLE!), awaitConsumer).pipe(
        Effect.ensuring(Effect.sync(() => input.close())),
        NodeRuntime.runMain,
    )
}
