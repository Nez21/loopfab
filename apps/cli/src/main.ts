#!/usr/bin/env node
import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { runArchive } from '@loopfab/archive'
import { runBuild } from '@loopfab/build'
import { runReview } from '@loopfab/review'
import { SandboxLive } from '@loopfab/sandbox'
import { runSpec } from '@loopfab/spec'
import { Cause, Effect, Layer, Option, Runtime } from 'effect'
import { CliOutput, Command } from 'effect/cli'

import { askInTerminal } from './ask.ts'
import { makeCli } from './command.ts'
import { processOutput, writeDiagnostic } from './output.ts'

const interactive = process.stdin.isTTY && process.stdout.isTTY
const write = processOutput()

makeCli(
    {
        spec: runSpec,
        build: runBuild,
        review: runReview,
        archive: runArchive,
        ask: interactive ? Option.some(askInTerminal) : Option.none(),
    },
    write,
).pipe(
    Command.run({ version: '0.0.0' }),
    Effect.provideService(CliOutput.Presenter, {
        present: (event) =>
            event._tag === 'InvalidInvocation'
                ? CliOutput.defaultPresenter
                      .present({ ...event, _tag: 'Help', reason: 'Implicit' })
                      .pipe(
                          Effect.andThen(
                              writeDiagnostic(
                                  write,
                                  CliOutput.defaultFormatter({ colors: false }).formatErrors(event.errors),
                              ),
                          ),
                      )
                : CliOutput.defaultPresenter.present(event),
    }),
    Effect.provide(Layer.mergeAll(NodeServices.layer, SandboxLive)),
    Effect.tapCause((cause) =>
        Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
            ? Effect.void
            : writeDiagnostic(write, Cause.pretty(cause)),
    ),
    NodeRuntime.runMain({ disableErrorReporting: true }),
)
