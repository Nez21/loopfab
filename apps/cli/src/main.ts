#!/usr/bin/env node
import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { runArchive } from '@loopfab/archive'
import { runBuild } from '@loopfab/build'
import { runReview } from '@loopfab/review'
import { SandboxLive } from '@loopfab/sandbox'
import { runSpec } from '@loopfab/spec'
import { Effect, Layer, Option } from 'effect'
import { Command } from 'effect/cli'

import { askInTerminal } from './ask.ts'
import { makeCli } from './command.ts'
import { processOutput } from './output.ts'

const interactive = process.stdin.isTTY && process.stdout.isTTY
const { write, teardown } = processOutput()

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
    Effect.provide(Layer.mergeAll(NodeServices.layer, SandboxLive)),
    NodeRuntime.runMain({ teardown }),
)
