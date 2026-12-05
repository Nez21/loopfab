#!/usr/bin/env node
import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { runBuild } from '@loopfab/build'
import { SandboxLive } from '@loopfab/sandbox'
import { Effect, Layer } from 'effect'
import { Command } from 'effect/cli'

import { makeCli } from './command.ts'

makeCli(runBuild).pipe(
    Command.run({ version: '0.0.0' }),
    Effect.provide(Layer.mergeAll(NodeServices.layer, SandboxLive)),
    NodeRuntime.runMain,
)
