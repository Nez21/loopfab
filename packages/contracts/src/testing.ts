import { Layer } from 'effect'

import { Agent } from './agent.ts'

export const makeAgentFake = (run: Agent['Service']['run']): Layer.Layer<Agent> => Layer.succeed(Agent, { run })
