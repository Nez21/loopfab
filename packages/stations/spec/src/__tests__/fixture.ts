import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CANDIDATE_REF, QUESTIONS_FILE } from '@loopfab/attempt'
import { AgentError, Quota, Spec } from '@loopfab/contracts'
import type { SpecDraft } from '@loopfab/contracts'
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
    readonly fail?: 'quota' | 'agent'
}

export interface ReviewTurn {
    readonly report?: string
    readonly fail?: 'quota' | 'agent'
}

export const asked = (...questions: string[]) =>
    JSON.stringify({ questions: questions.map((question) => ({ question })) })

export function specFixture(
    context: TestContext,
    turns: readonly Turn[],
    options: {
        readonly checks?: readonly string[]
        readonly baseFiles?: Readonly<Record<string, string>>
        readonly review?: {
            readonly turns: readonly ReviewTurn[]
            readonly reviewers: NonNullable<SpecDraft['reviewers']>
            readonly unavailable?: boolean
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
    const reviewed: { prompt: string; snapshot: string; contents: string; writable: boolean }[] = []
    const reviewerRestores: unknown[] = []
    const reports = new Map<string, string>()
    let checkIndex = 0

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
            review?.unavailable === true && spec.label.startsWith('review-')
                ? Effect.fail(new CreateFailed({ vm: spec.label, message: 'no capacity' }))
                : fake.service.create(spec).pipe(
                      Effect.map((vm) => ({
                          ...vm,
                          exec: (command) => {
                              if (spec.label === 'spec-check' && command.cmd === 'sh') {
                                  const stdout = checks[checkIndex++] ?? 'ok'

                                  return stdout === 'timeout'
                                      ? Effect.fail(
                                            new CommandTimeout({
                                                vm: vm.name,
                                                command: 'sh',
                                                timeoutMs: 1000,
                                                stdout: '',
                                                stderr: '',
                                            }),
                                        )
                                      : Effect.succeed(exited(stdout))
                              }

                              if (command.cmd === 'rm' && command.args?.includes(QUESTIONS_FILE)) {
                                  state.questions = undefined
                              }

                              return vm.exec(command)
                          },
                          listDirectory: (path) => {
                              const report = reports.get(vm.name)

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

            if (mount === undefined) {
                return agent
            }

            return makeAgentFake(
                (prompt) =>
                    Effect.gen(function* () {
                        const turn = review?.turns[reviewed.length]
                        const snapshot = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
                            cwd: mount.host,
                            encoding: 'utf8',
                        }).trim()
                        reviewed.push({
                            prompt,
                            snapshot,
                            contents: readFileSync(join(mount.host, 'specs/fixture/spec.md'), 'utf8'),
                            writable: mount.writable,
                        })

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
        feedback: Option.none(),
    }

    const problems = makeSpecFake((_item, stdout) =>
        Effect.succeed(stdout === 'ok' ? [] : stdout.split(',').map((message) => ({ message }))),
    )
    const policy =
        review === undefined
            ? problems
            : Layer.effect(
                  Spec,
                  Effect.map(Spec, (spec) => ({
                      ...spec,
                      draft: (item) => ({ ...spec.draft(item), reviewers: review.reviewers }),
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
        reviewerRestores,
        events: fake.events,
        layer: Layer.merge(sandbox, policy),
    }
}
