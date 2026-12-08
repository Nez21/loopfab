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

const answerOptions = ['--answers', '<file>']

export const specArgs = (request: SpecRequest, hasFinalReview: boolean, shouldIncludeAnswers = false) => [
    'loopfab',
    'spec',
    ...agentArgs(request),
    ...flag('--check-timeout', request.checkTimeoutSeconds),
    ...flag('--max-repairs', request.maxRepairs),
    ...flag('--max-question-rounds', request.maxQuestionRounds),
    ...(hasFinalReview ? ['--review'] : []),
    ...(request.json ? ['--json'] : []),
    ...(shouldIncludeAnswers ? answerOptions : []),
    '--',
    request.issue,
]

export const workflowArgs = (request: WorkflowRequest, shouldIncludeAnswers = false) => [
    'loopfab',
    'run',
    ...agentArgs(request),
    ...flag('--check', request.check.command),
    ...flag('--check-timeout', request.check.timeoutSeconds),
    ...(request.json ? ['--json'] : []),
    ...(shouldIncludeAnswers ? answerOptions : []),
    '--',
    request.workflow,
    request.issue,
]

const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

const shellQuote = (argument: string) => {
    if (controls.test(argument)) {
        const escaped = argument.replaceAll(/[\\'\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
            [...Buffer.from(character)].map((byte) => String.raw`\x` + byte.toString(16).padStart(2, '0')).join(''),
        )

        return "$'" + escaped + "'"
    }

    return "'" + argument.replaceAll("'", "'\"'\"'") + "'"
}

export const shellCommand = (args: readonly string[]) => args.map((argument) => shellQuote(argument)).join(' ')
