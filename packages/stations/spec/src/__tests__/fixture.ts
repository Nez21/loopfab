import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CANDIDATE_REF, QUESTIONS_FILE } from '@loopfab/attempt'
import { Agent, AgentError, Quota, Spec } from '@loopfab/contracts'
import type { SpecDraft, SpecReviewAssignment, SpecReviewStage } from '@loopfab/contracts'
import { makeAgentFake, makeSpecFake } from '@loopfab/contracts/testing'
import { CommandTimeout, CreateFailed, Sandbox, WORK } from '@loopfab/sandbox'
import type { ExecResult } from '@loopfab/sandbox'
import { makeSandboxFake } from '@loopfab/sandbox/testing'
import { Effect, Layer, Option, Stream } from 'effect'
import type { TestContext } from 'vitest'

import type { SpecInput } from '../index.ts'

const IMAGE = `fixture@sha256:${'0'.repeat(64)}`
const encoder = new TextEncoder()

export const session = { files: new Map([['sessions/rollout.jsonl', encoder.encode('{}\n')]]) }

const exited = (stdout: string): ExecResult => ({
    exitCode: stdout === 'ok' ? 0 : 1,
    stdout,
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
})

export interface Candidate {
    readonly commit: string
    readonly bytes: Buffer
}

export interface Turn {
    readonly files?: Readonly<Record<string, string>>
    readonly symlinks?: Readonly<Record<string, string>>
    readonly questions?: string
    readonly planning?: string
    readonly fail?: 'quota' | 'agent'
}

export interface ReviewTurn {
    readonly report?: string
    readonly emitTranscript?: boolean
    readonly fail?: 'quota' | 'agent'
}

export const asked = (...questions: string[]) =>
    JSON.stringify({ questions: questions.map((question) => ({ question })) })

export function specFixture(
    context: TestContext,
    turns: readonly Turn[],
    options: {
        readonly checks?: readonly (string | { readonly stdout: string; readonly exitCode: number })[]
        readonly baseFiles?: Readonly<Record<string, string>>
        readonly brainstorm?: SpecDraft['brainstorm']
        readonly review?: {
            readonly turns: readonly ReviewTurn[]
            readonly reviewers?: readonly SpecReviewAssignment[]
            readonly full?: readonly SpecReviewStage[]
            readonly unavailable?: boolean | number
        }
    } = {},
) {
    const { checks = [], review, baseFiles = {} } = options
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-spec-test-'))
    context.onTestFinished(() => rmSync(repository, { force: true, recursive: true }))

    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')
    writeFileSync(join(repository, 'base.txt'), 'committed base\n')

    for (const [path, contents] of Object.entries(baseFiles)) {
        mkdirSync(dirname(join(repository, path)), { recursive: true })
        writeFileSync(join(repository, path), contents)
    }

    git('add', '.')
    git('commit', '-m', 'base')
    const base = git('rev-parse', 'HEAD')

    const commitTurn = (turn: Turn): Candidate | undefined => {
        if (turn.files === undefined && turn.symlinks === undefined) {
            return
        }

        const files = Object.entries(turn.files ?? {})
        const symlinks = Object.entries(turn.symlinks ?? {})

        for (const [path, contents] of files) {
            mkdirSync(dirname(join(repository, path)), { recursive: true })
            writeFileSync(join(repository, path), contents)
        }

        for (const [path, target] of symlinks) {
            mkdirSync(dirname(join(repository, path)), { recursive: true })
            symlinkSync(target, join(repository, path))
        }

        git('add', '--all')
        git('commit', '--quiet', '-m', 'candidate')
        const commit = git('rev-parse', 'HEAD')
        const path = join(repository, '.git', 'candidate.bundle')
        git('update-ref', CANDIDATE_REF, commit)
        git('bundle', 'create', path, CANDIDATE_REF, `^${base}`)
        git('update-ref', '-d', CANDIDATE_REF)
        git('reset', '--hard', '--quiet', base)

        return { commit, bytes: readFileSync(path) }
    }

    const state: { candidate: Candidate | undefined; questions: string | undefined } = {
        candidate: undefined,
        questions: undefined,
    }
    const prompts: string[] = []
    const restored: unknown[] = []
    const reviewed: {
        prompt: string
        snapshot: string
        contents: string
        writable: boolean
        hasBaseline: boolean
        prior: string | undefined
    }[] = []
    const reviewerRestores: unknown[] = []
    const reports = new Map<string, string>()
    const messages = new Map<string, string>()
    const dispatchStages: string[] = []
    let checkIndex = 0
    let reviewStarts = 0

    const fake = makeSandboxFake({
        scripts: [
            {
                argv: ['git'],
                reply: (command) => {
                    const args = command.args ?? []

                    if (args.includes('write-tree')) {
                        return { stdout: state.candidate?.commit ?? base }
                    }

                    if (args.includes('log')) {
                        return { stdout: base }
                    }

                    if (state.candidate && args.includes('commit-tree')) {
                        return { stdout: state.candidate.commit }
                    }

                    return {}
                },
            },
            { argv: ['true'], reply: {} },
            { argv: ['rm'], reply: {} },
            { argv: ['sh'], reply: {} },
        ],
    })

    const sandbox = Layer.succeed(Sandbox, {
        ...fake.service,
        create: (spec) =>
            spec.label.startsWith('review-') &&
            spec.label !== 'review-orchestrator' &&
            (review?.unavailable === true || review?.unavailable === ++reviewStarts)
                ? Effect.fail(new CreateFailed({ vm: spec.label, message: 'no capacity' }))
                : fake.service.create(spec).pipe(
                      Effect.map((vm) => ({
                          ...vm,
                          exec: (command) => {
                              if (spec.label === 'spec-check' && command.cmd === 'sh') {
                                  const check = checks[checkIndex++] ?? 'ok'

                                  return check === 'timeout'
                                      ? Effect.fail(
                                            new CommandTimeout({
                                                vm: vm.name,
                                                command: 'sh',
                                                timeoutMs: 1000,
                                                stdout: '',
                                                stderr: '',
                                            }),
                                        )
                                      : Effect.succeed(
                                            typeof check === 'string'
                                                ? exited(check)
                                                : { ...exited(check.stdout), exitCode: check.exitCode },
                                        )
                              }

                              if (command.cmd === 'rm' && command.args?.includes(QUESTIONS_FILE)) {
                                  state.questions = undefined
                              }

                              return vm.exec(command)
                          },
                          listDirectory: (path) => {
                              const report = reports.get(vm.name)
                              const message = messages.get(vm.name)

                              if (path === '/tmp' && message !== undefined) {
                                  return Effect.succeed([
                                      {
                                          name: vm.name.includes('orchestrator')
                                              ? 'loopfab-dispatch.json'
                                              : 'loopfab-planning.json',
                                          size: Buffer.byteLength(message),
                                          kind: 'file' as const,
                                      },
                                  ])
                              }

                              if (path === '/tmp' && report !== undefined) {
                                  return Effect.succeed([
                                      {
                                          name: 'loopfab-review.json',
                                          size: Buffer.byteLength(report),
                                          kind: 'file' as const,
                                      },
                                  ])
                              }

                              if (path === '/tmp/loopfab' && state.candidate) {
                                  return Effect.succeed([
                                      {
                                          name: 'candidate.bundle',
                                          size: state.candidate.bytes.length,
                                          kind: 'file' as const,
                                      },
                                  ])
                              }

                              if (path === '/tmp' && state.questions !== undefined) {
                                  return Effect.succeed([
                                      {
                                          name: 'loopfab-questions.json',
                                          size: Buffer.byteLength(state.questions),
                                          kind: 'file' as const,
                                      },
                                  ])
                              }

                              return vm.listDirectory(path)
                          },
                          readFile: (path) => {
                              const report = reports.get(vm.name)
                              const message = messages.get(vm.name)

                              if (
                                  message !== undefined &&
                                  (path === '/tmp/loopfab-dispatch.json' || path === '/tmp/loopfab-planning.json')
                              ) {
                                  return Stream.make(encoder.encode(message))
                              }

                              if (path === '/tmp/loopfab-review.json' && report !== undefined) {
                                  return Stream.make(encoder.encode(report))
                              }

                              if (path === '/tmp/loopfab/candidate.bundle' && state.candidate) {
                                  return Stream.make(state.candidate.bytes)
                              }

                              if (path === QUESTIONS_FILE && state.questions !== undefined) {
                                  return Stream.make(encoder.encode(state.questions))
                              }

                              return vm.readFile(path)
                          },
                      })),
                  ),
    })

    const agent = makeAgentFake(
        (prompt) =>
            Effect.suspend((): Effect.Effect<void, Quota | AgentError> => {
                const turn = turns[prompts.length] ?? {}
                prompts.push(prompt)

                if (turn.fail === 'quota') {
                    return Effect.fail(new Quota())
                }

                if (turn.fail === 'agent') {
                    return Effect.fail(new AgentError({ reason: 'exit', exitCode: 1 }))
                }

                const candidate = commitTurn(turn)

                if (candidate) {
                    state.candidate = candidate
                }

                state.questions = turn.questions

                return Effect.void
            }),
        {
            save: Effect.succeed(Option.some(session)),
            restore: (saved) => Effect.sync(() => void restored.push(saved)),
        },
    )

    const input: SpecInput = {
        repository,
        base,
        workItem: { id: 'fixture', body: 'Specify the fixture' },
        message: 'Spec publication',
        identity: { name: 'Loopfab', email: 'loopfab@example.test', timestamp: 1_800_000_000 },
        agentVm: { label: 'spec-agent', image: IMAGE },
        bindAgent: (vm) => {
            const mount = vm.mounts.find(({ guest }) => guest === WORK)

            if (vm.name.includes('orchestrator')) {
                return makeAgentFake((prompt) =>
                    Effect.sync(() => {
                        const ids =
                            /using exactly these IDs in order: ([a-z0-9, -]+)\./.exec(prompt)?.[1]?.split(', ') ?? []
                        dispatchStages.push(ids.join(','))
                        messages.set(
                            vm.name,
                            JSON.stringify({ assignments: ids.map((id) => ({ id, prompt: `Dispatched ${id}` })) }),
                        )
                    }),
                )
            }

            if (mount === undefined) {
                return Layer.effect(
                    Agent,
                    Effect.map(Agent, (service) => ({
                        ...service,
                        run: (prompt) => {
                            const message = turns[prompts.length]?.planning

                            if (message === undefined) {
                                messages.delete(vm.name)
                            } else {
                                messages.set(vm.name, message)
                            }

                            return service.run(prompt)
                        },
                    })),
                ).pipe(Layer.provide(agent))
            }

            return makeAgentFake(
                (prompt, transcript) =>
                    Effect.gen(function* () {
                        const turn = review?.turns[reviewed.length]
                        const snapshot = readFileSync(join(mount.host, '.git/HEAD'), 'utf8').startsWith('ref:')
                            ? ''
                            : execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
                                  cwd: mount.host,
                                  encoding: 'utf8',
                              }).trim()
                        const prior = vm.mounts.find(({ guest }) => guest === '/tmp/loopfab-prior-reports')
                        reviewed.push({
                            prompt,
                            snapshot,
                            contents: existsSync(join(mount.host, 'specs/fixture/spec.md'))
                                ? readFileSync(join(mount.host, 'specs/fixture/spec.md'), 'utf8')
                                : '',
                            writable: mount.writable,
                            hasBaseline: existsSync(join(mount.host, 'base.txt')),
                            prior:
                                prior === undefined
                                    ? undefined
                                    : readFileSync(join(prior.host, 'reports.json'), 'utf8'),
                        })

                        if (transcript !== undefined && turn?.emitTranscript) {
                            yield* transcript({
                                type: 'agent.message',
                                data: { itemId: 'reviewer-message', text: prompt.split('\n', 1)[0]! },
                            })
                        }

                        if (turn?.fail === 'quota') {
                            return yield* new Quota()
                        }

                        if (turn?.fail === 'agent') {
                            return yield* new AgentError({ reason: 'exit', exitCode: 1 })
                        }

                        if (turn?.report !== undefined) {
                            reports.set(vm.name, turn.report)
                        }
                    }),
                { restore: (saved) => Effect.sync(() => void reviewerRestores.push(saved)) },
            )
        },
        checkImage: IMAGE,
        checkTimeoutMs: 1000,
        maxRepairs: 1,
        maxQuestionRounds: 2,
        answers: Option.none(),
        ...(review?.reviewers !== undefined && { finalReview: true }),
        feedback: Option.none(),
    }

    const stages =
        review?.full ?? (review?.reviewers === undefined ? [] : [{ name: 'Review', assignments: review.reviewers }])
    const problems = makeSpecFake((_item, stdout) =>
        Effect.succeed(stdout === 'ok' ? [] : stdout.split(',').map((message) => ({ message }))),
    )
    const policy =
        review === undefined && options.brainstorm === undefined
            ? problems
            : Layer.effect(
                  Spec,
                  Effect.map(Spec, (spec) => ({
                      ...spec,
                      draft: (item) => ({
                          ...spec.draft(item),
                          brainstorm: options.brainstorm,
                          ...(stages.length > 0 && {
                              review: {
                                  prompt: 'Orchestrate',
                                  stages,
                                  implementationFile: 'spec.md',
                                  implementationHeading: 'Detailed Implementation Plan',
                              },
                          }),
                      }),
                  })),
              ).pipe(Layer.provide(problems))

    return {
        repository,
        base,
        git,
        input,
        prompts,
        restored,
        reviewed,
        dispatchStages,
        reviewerRestores,
        events: fake.events,
        layer: Layer.merge(sandbox, policy),
    }
}
