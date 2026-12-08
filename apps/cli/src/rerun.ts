import { Option } from 'effect'

import type { AgentRequest, SpecRequest } from './request.ts'
import type { WorkflowRequest } from './workflow-run.ts'

const flag = (name: string, value: Option.Option<string | number>) =>
    Option.isSome(value) ? [name, String(value.value)] : []

const agentArgs = (request: AgentRequest) => [
    '--base-url',
    request.baseUrl,
    ...flag('--model', request.model),
    ...flag('--agent-image', request.agentImage),
    ...flag('--check-image', request.checkImage),
    ...flag('--agent-timeout', request.agentTimeoutSeconds),
    ...flag('--dns', request.dns),
    ...(request.dnsAllowPrivate ? ['--dns-allow-private'] : []),
]

export const specArgs = (request: SpecRequest, hasFinalReview: boolean) => [
    'loopfab',
    'spec',
    ...agentArgs(request),
    ...flag('--check-timeout', request.checkTimeoutSeconds),
    ...flag('--max-repairs', request.maxRepairs),
    ...flag('--max-question-rounds', request.maxQuestionRounds),
    ...(hasFinalReview ? ['--review'] : []),
    '--',
    request.issue,
]

export const workflowArgs = (request: WorkflowRequest) => [
    'loopfab',
    'run',
    ...agentArgs(request),
    ...flag('--check', request.check.command),
    ...flag('--check-timeout', request.check.timeoutSeconds),
    '--',
    request.workflow,
    request.issue,
]

export const answerArgs = (args: readonly string[]) => [
    ...args.slice(0, args.lastIndexOf('--')),
    '--answers',
    '<file>',
    ...args.slice(args.lastIndexOf('--')),
]

export const shellCommand = (args: readonly string[]) =>
    args.map((argument) => "'" + argument.replaceAll("'", "'\"'\"'") + "'").join(' ')
