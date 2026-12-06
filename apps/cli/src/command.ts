import { Config, Console, Effect, Schema } from 'effect'
import { Argument, Command, Flag } from 'effect/cli'

import { RunEnded } from './errors.ts'
import { API_KEY_ENV, BASE_URL_ENV } from './request.ts'
import { runIssue } from './run.ts'
import type { Build } from './run.ts'
import { showStatus } from './status.ts'
import { exitCode, failureDetails, summary } from './summary.ts'

const Seconds = Schema.Int.check(Schema.isGreaterThan(0))
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const fromEnv = (name: string, variable: string, description: string) =>
    Flag.String(name).pipe(
        Flag.withDescription(`${description} (env ${variable})`),
        Flag.withFallbackConfig(Config.String(variable)),
    )

export const makeCli = (build: Build) => {
    const run = Command.make(
        'run',
        {
            issue: Argument.String('issue').pipe(Argument.withDescription('Markdown issue file')),
            check: Flag.String('check').pipe(Flag.withDescription('Shell command that checks the candidate')),
            checkTimeout: Flag.Int('check-timeout').pipe(
                Flag.withSchema(Seconds),
                Flag.withDescription('Check timeout in seconds'),
                Flag.withDefault(600),
            ),
            agentTimeout: Flag.Int('agent-timeout').pipe(
                Flag.withSchema(Seconds),
                Flag.withDescription('Agent turn timeout in seconds'),
                Flag.withDefault(1800),
            ),
            maxRepairs: Flag.Int('max-repairs').pipe(
                Flag.withSchema(Count),
                Flag.withDescription('Repair turns allowed after a failed check'),
                Flag.withDefault(2),
            ),
            baseUrl: fromEnv('base-url', BASE_URL_ENV, 'Responses API base URL').pipe(
                Flag.withDefault('https://api.openai.com/v1'),
            ),
            model: fromEnv('model', 'LOOPFAB_MODEL', 'Model name'),
            agentImage: fromEnv('agent-image', 'LOOPFAB_AGENT_IMAGE', 'Agent image digest reference'),
            checkImage: Flag.String('check-image').pipe(
                Flag.withDescription('Check image digest reference, defaults to the agent image'),
                Flag.optional,
            ),
            dns: Flag.String('dns').pipe(Flag.withDescription('Guest DNS resolver IP address'), Flag.optional),
            dnsAllowPrivate: Flag.Boolean('dns-allow-private').pipe(
                Flag.withDescription('Accept private addresses from the --dns resolver'),
                Flag.withDefault(false),
            ),
        },
        Effect.fn(function* (flags) {
            const key = yield* Config.option(Config.Redacted(API_KEY_ENV))
            const ran = yield* runIssue(
                {
                    cwd: process.cwd(),
                    issue: flags.issue,
                    check: { command: flags.check, timeoutMs: flags.checkTimeout * 1000 },
                    baseUrl: flags.baseUrl,
                    model: flags.model,
                    key,
                    agentImage: flags.agentImage,
                    checkImage: flags.checkImage,
                    agentTimeoutMs: flags.agentTimeout * 1000,
                    maxRepairs: flags.maxRepairs,
                    dns: flags.dns,
                    dnsAllowPrivate: flags.dnsAllowPrivate,
                },
                build,
            ).pipe(
                Effect.catchTag('Refused', (refused) =>
                    Console.error(`refused: ${refused.reason}`).pipe(Effect.andThen(new RunEnded({ code: 2 }))),
                ),
            )

            const rerun = `rerun \`loopfab run ${flags.issue}\` to continue`

            if (ran.result._tag === 'failed') {
                for (const line of failureDetails(ran.result.failure)) {
                    yield* Console.error(line)
                }

                yield* Console.error(rerun)
            } else {
                yield* Console.log(summary(ran.result))

                if (ran.result.outcome._tag === 'quota') {
                    yield* Console.log(`paused: ${rerun}`)
                }
            }

            yield* Console.log(`show: loopfab status ${ran.id}`)

            const code = exitCode(ran.result)

            if (code !== 0) {
                return yield* new RunEnded({ code })
            }
        }),
    ).pipe(Command.withDescription('Run or continue the build for an issue file'))

    const status = Command.make(
        'status',
        { id: Argument.String('id').pipe(Argument.withDescription('Run ID'), Argument.optional) },
        Effect.fn(function* ({ id }) {
            const lines = yield* showStatus(process.cwd(), id).pipe(
                Effect.catchTags({
                    Refused: (refused) =>
                        Console.error(`refused: ${refused.reason}`).pipe(Effect.andThen(new RunEnded({ code: 2 }))),
                    UnknownRun: (unknown) =>
                        Console.error(`no run recorded for ${unknown.id}`).pipe(
                            Effect.andThen(new RunEnded({ code: 1 })),
                        ),
                }),
            )

            for (const line of lines) {
                yield* Console.log(line)
            }
        }),
    ).pipe(Command.withDescription('Show recorded runs'))

    return Command.make('loopfab').pipe(Command.withSubcommands([run, status]))
}
