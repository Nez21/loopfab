#!/usr/bin/env node
import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { runArchive } from '@loopfab/archive'
import { runBuild } from '@loopfab/build'
import { runReview } from '@loopfab/review'
import { SandboxLive } from '@loopfab/sandbox'
import { scoreChange } from '@loopfab/score'
import { runScript } from '@loopfab/script'
import { runSpec } from '@loopfab/spec'
import { runVerify } from '@loopfab/verify'
import { Cause, Effect, Layer, Option, Runtime } from 'effect'
import { CliOutput, Command } from 'effect/cli'

import { askInTerminal } from './ask.ts'
import { makeCli } from './command.ts'
import { processOutput, writeDiagnostic } from './output.ts'

const interactive = process.stdin.isTTY && process.stdout.isTTY
const write = processOutput()
const isJson = process.argv.slice(2).includes('--json')

makeCli(
    {
        spec: runSpec,
        build: runBuild,
        review: runReview,
        verify: runVerify,
        archive: runArchive,
        script: runScript,
        score: scoreChange,
        ask: interactive ? Option.some(askInTerminal) : Option.none(),
    },
    write,
).pipe(
    Command.run({ version: '0.0.0' }),
    Effect.provideService(CliOutput.Presenter, {
        present: (event) => {
            if (event._tag !== 'InvalidInvocation') {
                return CliOutput.defaultPresenter.present(event)
            }

            const formatter = CliOutput.defaultFormatter({ colors: false })
            const help = isJson
                ? writeDiagnostic(write, formatter.formatHelpDoc(event.helpDoc))
                : CliOutput.defaultPresenter.present({ ...event, _tag: 'Help', reason: 'Implicit' })

            return help.pipe(Effect.andThen(writeDiagnostic(write, formatter.formatErrors(event.errors))))
        },
    }),
    Effect.provide(Layer.mergeAll(NodeServices.layer, SandboxLive)),
    Effect.tapCause((cause) =>
        Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
            ? Effect.void
            : writeDiagnostic(write, Cause.pretty(cause)),
    ),
    NodeRuntime.runMain({ disableErrorReporting: true }),
)
