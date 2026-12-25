import { resolve } from 'node:path'

import { issueDigest } from '@loopfab/build'
import { Spec, Transcripts } from '@loopfab/contracts'
import type { Sandbox } from '@loopfab/sandbox'
import type { ScoreInput, ScoreOutcome, StageFailure } from '@loopfab/score'
import { makeOpenSpec } from '@loopfab/spec-egm-openspec'
import { makeGitRunState } from '@loopfab/state-gitref'
import { Clock, Effect, Option, Redacted } from 'effect'

import { agentAccess } from './agent.ts'
import { builtCommits, unreadable, validWorkItemId } from './built.ts'
import { loadConfig } from './config.ts'
import { Refused } from './errors.ts'
import { git } from './git.ts'
import { runStage } from './lifecycle.ts'
import { checkHost, checkSandbox, readIssueFile, refuse, repositoryOf, resolveBase } from './preflight.ts'
import type { ScoreRequest } from './request.ts'
import { SCORERS_FOLDER, loadScorers } from './scorers.ts'
import type { Scorer } from './scorers.ts'
import { appendScore } from './scores.ts'
import type { ScoreEntry } from './scores.ts'
import { scoreSettings } from './settings.ts'
import { noteRun } from './telemetry.ts'
import { TranscriptStore, decodeTranscript } from './transcripts.ts'
import { WORKFLOW_NAMESPACE, loadWorkflowRun } from './workflow-run.ts'

export type Score = (input: ScoreInput) => Effect.Effect<ScoreOutcome, StageFailure, Sandbox>

export type ScorerResult =
    | { readonly _tag: 'scored'; readonly entry: ScoreEntry; readonly storeProblem?: string }
    | { readonly _tag: 'not-scored'; readonly scorer: string; readonly reason: string }
    | { readonly _tag: 'quota'; readonly scorer: string; readonly remaining: readonly string[] }

interface ScoredRun {
    readonly repository: string
    readonly base: string
    readonly head: string
    readonly issue: string
    readonly workflow?: string
}

const NOT_SCORED = {
    report: 'the judge wrote no valid report',
    agent: 'the judge failed',
}

const commitExists = Effect.fnUntraced(function* (repository: string, commit: string) {
    const found = yield* git(repository, ['rev-parse', '--verify', '--quiet', commit + '^{commit}'])

    if (found.code !== 0) {
        return yield* refuse(`commit ${commit} of the run is missing`)
    }
})

const scoredRun = Effect.fnUntraced(function* (cwd: string, id: string) {
    yield* validWorkItemId(id)

    const repository = yield* repositoryOf(cwd)
    const found = yield* loadWorkflowRun(id).pipe(
        Effect.mapError(unreadable),
        Effect.provide(makeGitRunState(repository, WORKFLOW_NAMESPACE)),
    )

    if (Option.isNone(found)) {
        return (yield* builtCommits(cwd, id)) satisfies ScoredRun
    }

    const { workflow, base, issue, steps } = found.value.record
    const head = steps.findLast((step) => step.stage === 'build' && step.commit !== undefined)?.commit

    if (head === undefined) {
        return yield* refuse(`run ${id} has not published a build`)
    }

    return { repository, base, head, issue, workflow } satisfies ScoredRun
})

const selectScorers = Effect.fnUntraced(function* (scorers: readonly Scorer[], names: readonly string[]) {
    if (scorers.length === 0) {
        return yield* refuse(`no scorers: commit a scorer to ${SCORERS_FOLDER}/<name>.md`)
    }

    const unknown = names.find((name) => scorers.every((scorer) => scorer.name !== name))

    if (unknown !== undefined) {
        return yield* refuse(`no scorer named ${unknown}; use ${scorers.map(({ name }) => name).join(', ')}`)
    }

    return names.length === 0 ? scorers : scorers.filter(({ name }) => names.includes(name))
})

const keptTurns = Effect.fnUntraced(function* (id: string, { repository, base, workflow }: ScoredRun) {
    const store = yield* TranscriptStore
    const texts = yield* Effect.gen(function* () {
        const transcripts = yield* Transcripts
        const numbers = yield* transcripts.list(id)

        return yield* Effect.forEach(numbers, (number) => transcripts.read(id, number), { concurrency: 8 })
    }).pipe(
        Effect.provide(store(repository)),
        Effect.mapError(
            (failure) => new Refused({ reason: `cannot read transcripts: ${failure.detail ?? failure.operation}` }),
        ),
    )

    return texts.flatMap((stored) => {
        const text = Option.getOrElse(stored, () => '')

        return Option.match(decodeTranscript(text), {
            onNone: () => [],
            onSome: ({ header }) =>
                header.workflow === workflow && header.base === base && header.stage !== 'score'
                    ? [{ stage: header.stage, prompt: header.prompt, text }]
                    : [],
        })
    })
})

const readIssue = Effect.fnUntraced(function* (request: ScoreRequest, run: ScoredRun) {
    if (Option.isNone(request.issue)) {
        return
    }

    const { body } = yield* readIssueFile(resolve(request.cwd, request.issue.value))

    if (issueDigest(body) !== run.issue) {
        return yield* refuse(`the issue changed since run ${request.id} started`)
    }

    return body
})

const specDirectoryOf = Effect.fnUntraced(function* (id: string, { repository, head }: ScoredRun) {
    const { directory } = (yield* Spec.pipe(Effect.provide(makeOpenSpec()))).conformance(id)
    const entry = yield* git(repository, ['ls-tree', '-z', '--full-tree', head, '--', directory])

    return entry.code === 0 && entry.stdout.startsWith('040000 tree ') ? directory : undefined
})

export const scoreWork = Effect.fn('cli.score')(function* <E, R>(
    request: ScoreRequest,
    score: Score,
    report: (result: ScorerResult) => Effect.Effect<void, E, R>,
) {
    const { id } = request
    const run = yield* scoredRun(request.cwd, id)
    const { repository, base, head } = run
    yield* commitExists(repository, base)
    yield* commitExists(repository, head)

    const current = yield* resolveBase(repository, Option.none(), id)
    const config = yield* loadConfig(repository, current)
    yield* noteRun({ base })

    const scorers = yield* selectScorers(yield* loadScorers(repository, current), request.scorers)
    const issue = yield* readIssue(request, run)
    const specDirectory = yield* specDirectoryOf(id, run)
    const turns = yield* keptTurns(id, run)
    const firstPrompt = turns[0]?.prompt

    if (issue === undefined && specDirectory === undefined && firstPrompt === undefined) {
        return yield* refuse(
            `run ${id} has no spec change and no transcripts, so nothing says what was asked; pass the issue file with --issue`,
        )
    }

    const access = yield* checkHost(request)
    const settings = yield* scoreSettings(request, config)
    const agent = yield* agentAccess(request, settings, access)
    yield* checkSandbox

    const key = Redacted.value(access.key)
    const protect = (text: string) => (key === '' ? text : text.replaceAll(key, () => '[redacted]'))

    const runScorer = Effect.fnUntraced(function* (scorer: Scorer, remaining: readonly string[]) {
        const { name, target, labels, passingScore } = scorer
        const transcripts = turns.flatMap(({ stage, text }) => (stage === target ? [text] : []))

        if (target !== 'change' && transcripts.length === 0) {
            return {
                _tag: 'not-scored',
                scorer: name,
                reason: `run ${id} has no ${target} transcripts`,
            } satisfies ScorerResult
        }

        const outcome = yield* runStage(
            score({
                repository,
                base,
                head,
                rubric: scorer.rubric,
                labels: labels.map(({ value, description }) => ({
                    value,
                    ...(description !== undefined && { description }),
                })),
                ...(issue !== undefined && { issue }),
                ...(firstPrompt !== undefined && { firstPrompt }),
                ...(specDirectory !== undefined && { specDirectory }),
                ...(target !== 'change' && { turns: { stage: target, transcripts } }),
                ...agent,
            }),
            { workItem: id, stage: 'score', step: name },
            ({ _tag }) => _tag,
        )

        if (outcome._tag === 'quota') {
            return { _tag: 'quota', scorer: name, remaining } satisfies ScorerResult
        }

        const label = outcome._tag === 'scored' ? labels.find(({ value }) => value === outcome.label) : undefined

        if (label === undefined || outcome._tag === 'not-scored') {
            return {
                _tag: 'not-scored',
                scorer: name,
                reason: NOT_SCORED[outcome._tag === 'not-scored' ? outcome.reason : 'report'],
            } satisfies ScorerResult
        }

        const entry: ScoreEntry = {
            scoredAt: new Date(yield* Clock.currentTimeMillis).toISOString(),
            scorer: name,
            target,
            version: scorer.object,
            model: settings.model,
            base,
            commit: head,
            label: label.value,
            score: label.score,
            passingScore,
            reason: protect(outcome.reason),
        }

        return yield* appendScore(repository, id, entry).pipe(
            Effect.uninterruptible,
            Effect.as<ScorerResult>({ _tag: 'scored', entry }),
            Effect.catch((error) =>
                Effect.succeed<ScorerResult>({
                    _tag: 'scored',
                    entry,
                    storeProblem: error.detail ?? error.operation,
                }),
            ),
        )
    })

    const results: ScorerResult[] = []

    for (const [index, scorer] of scorers.entries()) {
        const remaining = scorers.slice(index).map(({ name }) => name)
        const result = yield* runScorer(scorer, remaining).pipe(
            Effect.catchTag('StageFailure', (failure) =>
                Effect.succeed<ScorerResult>({
                    _tag: 'not-scored',
                    scorer: scorer.name,
                    reason: `failed during ${failure.phase} (${failure.operation})${failure.detail === undefined ? '' : `: ${failure.detail}`}`,
                }),
            ),
        )
        results.push(result)
        yield* report(result)

        if (result._tag === 'quota') {
            break
        }
    }

    return results
}, Effect.scoped)

export const scoreOutcome = (results: readonly ScorerResult[]) => {
    if (results.some(({ _tag }) => _tag === 'quota')) {
        return { outcome: 'quota', exitCode: 3 }
    }

    return results.every((result) => result._tag === 'scored' && result.storeProblem === undefined)
        ? { outcome: 'scored', exitCode: 0 }
        : { outcome: 'not-scored', exitCode: 1 }
}
