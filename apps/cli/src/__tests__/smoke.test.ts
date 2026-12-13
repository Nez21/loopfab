import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { repositoryFixture, temporaryDirectory, write } from './fixture.ts'

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url))
const isEnabled = process.env['LOOPFAB_CLI_SMOKE'] === '1'

const loopfab = (cwd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    spawnSync(process.execPath, [MAIN, ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, ...env },
        timeout: 1_200_000,
    })

const dnsFlags = () => {
    const dns = process.env['LOOPFAB_CLI_SMOKE_DNS']

    if (!dns) {
        return []
    }

    return process.env['LOOPFAB_CLI_SMOKE_DNS_ALLOW_PRIVATE'] === '1'
        ? ['--dns', dns, '--dns-allow-private']
        : ['--dns', dns]
}

const requireApi = () => {
    const missing = ['LOOPFAB_MODEL', 'LOOPFAB_AGENT_IMAGE', 'OPENAI_API_KEY'].filter(
        (name) => (process.env[name] ?? '') === '',
    )

    if (missing.length > 0) {
        throw new Error(`Set ${missing.join(', ')} for the CLI smoke`)
    }
}

const QUOTA_API = { OPENAI_API_KEY: 'not-a-real-key', LOOPFAB_MODEL: 'any' }
const QUOTA_URL = ['--base-url', 'https://httpbin.org/status/429?x=']
const ACCEPTANCE = 'node --test --test-reporter=junit --test-reporter-destination=$LOOPFAB_JUNIT $LOOPFAB_TEST_FILES'

const summaryOf = (stdout: string) =>
    stdout
        .split('\n')
        .filter((line) => !/^\[[^\]]+ \/ /.test(line))
        .join('\n')

const fixture = (context: Parameters<typeof repositoryFixture>[0]) => {
    const repository = repositoryFixture(context)
    write(
        repository.repository,
        'answer.test.mjs',
        `import { strictEqual } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
test('answer', () => strictEqual(readFileSync('answer.txt', 'utf8').trim(), 'correct'))
`,
    )
    repository.git('add', '.')
    repository.git('commit', '-m', 'add check')
    write(repository.repository, 'answer.md', 'Create `answer.txt` whose only content is the word `correct`.\n')

    return repository
}

describe.skipIf(!isEnabled)('loopfab build against real microVMs', () => {
    it('publishes one checked commit through the configured Responses API', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        const result = loopfab(repository, ['build', 'answer.md', '--check', 'node --test', ...dnsFlags()])

        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(
            /^published loopfab\/build\/answer at [0-9a-f]{40}\nshow: loopfab status answer$/m,
        )
        expect(git('show', 'loopfab/build/answer:answer.txt').trim()).toBe('correct')
        expect(git('rev-parse', 'loopfab/build/answer^')).toBe(git('rev-parse', 'HEAD'))
        expect(git('rev-list', '--count', 'HEAD..loopfab/build/answer')).toBe('1')

        const progress = JSON.parse(git('show', 'refs/loopfab/runs/build/answer:files/progress.json'))
        expect(progress.outcome._tag).toBe('published')
        expect(loopfab(repository, ['status', 'answer']).stdout).toContain('status: finished\n')
    }, 600_000)

    it('repairs a failed check in the same session', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        write(
            repository,
            'answer.md',
            'Create `answer.txt` containing one lowercase word of your choice. If a check fails, follow its output.\n',
        )
        const check = `node -e "const word = require('node:fs').readFileSync('answer.txt', 'utf8').trim(); if (word !== 'mango') { console.error('answer.txt must contain exactly the word mango'); process.exit(1) }"`
        const result = loopfab(repository, ['build', 'answer.md', '--check', check, ...dnsFlags()])

        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(/^published loopfab\/build\/answer at [0-9a-f]{40} after [12] repairs?$/m)
        expect(git('show', 'loopfab/build/answer:answer.txt').trim()).toBe('mango')
    }, 900_000)

    it('continues a quota-paused run', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        const paused = loopfab(
            repository,
            ['build', 'answer.md', '--check', 'node --test', ...QUOTA_URL, ...dnsFlags()],
            QUOTA_API,
        )

        expect(paused.status).toBe(3)
        expect(paused.stdout).toMatch(/^paused: rerun `'loopfab' 'build' 'answer\.md' .*` to continue$/m)
        expect(loopfab(repository, ['status']).stdout).toBe('build\tanswer\tpaused\tquota\n')

        const resumed = loopfab(repository, ['build', 'answer.md', '--check', 'node --test', ...dnsFlags()])

        expect(resumed.stderr).toBe('')
        expect(resumed.status).toBe(0)
        expect(git('show', 'loopfab/build/answer:answer.txt').trim()).toBe('correct')
        expect(loopfab(repository, ['build', 'answer.md', '--check', 'node --test']).status).toBe(2)
    }, 600_000)

    it('ends as quota when the API answers 429', (context) => {
        const image = process.env['LOOPFAB_AGENT_IMAGE']

        if (!image) {
            throw new Error('Set LOOPFAB_AGENT_IMAGE for the CLI smoke')
        }

        const { repository, git } = fixture(context)
        const result = loopfab(
            repository,
            ['build', 'answer.md', '--check', 'node --test', ...QUOTA_URL, ...dnsFlags()],
            QUOTA_API,
        )

        expect(result.status).toBe(3)
        expect(result.stdout).toMatch(/^quota$/m)
        expect(git('branch', '--list', 'loopfab/build/answer')).toBe('')
    }, 600_000)
})

const specFixture = (context: Parameters<typeof repositoryFixture>[0]) => {
    const repository = repositoryFixture(context)
    write(repository.repository, 'openspec/config.yaml', 'schema: spec-driven\n')
    write(repository.repository, 'openspec/specs/.gitkeep', '')
    write(repository.repository, 'openspec/changes/archive/.gitkeep', '')
    write(repository.repository, 'greet.mjs', 'export const greet = (name) => `Hello, ${name}!`\n')
    repository.git('add', '.')
    repository.git('commit', '-m', 'openspec project')
    write(
        repository.repository,
        'add-farewell.md',
        'Add a `farewell(name)` function next to `greet` in `greet.mjs` that returns `Goodbye, <name>!`. ' +
            'It takes one string and has no other behaviour.\n',
    )

    return repository
}

describe.skipIf(!isEnabled)('loopfab spec against real microVMs', () => {
    it('drafts, publishes and then builds an OpenSpec change', (context) => {
        requireApi()
        const { repository, git } = specFixture(context)
        const answers = join(temporaryDirectory(context), 'answers.txt')
        write('/', answers, 'No further constraints. Choose the simplest option and record it as an assumption.\n')
        let result = loopfab(repository, ['spec', 'add-farewell.md', ...dnsFlags()])

        for (let round = 0; round < 3 && result.status === 5; round += 1) {
            result = loopfab(repository, ['spec', 'add-farewell.md', '--answers', answers, ...dnsFlags()])
        }

        expect(result.stderr).toBe('')
        expect(result.stdout).toMatch(/^published loopfab\/spec\/add-farewell at [0-9a-f]{40}/m)
        expect(result.status).toBe(0)
        expect(git('rev-parse', 'loopfab/spec/add-farewell^')).toBe(git('rev-parse', 'HEAD'))
        const changed = git('diff', '--name-only', 'HEAD', 'loopfab/spec/add-farewell').split('\n')
        expect(changed.every((path) => path.startsWith('openspec/changes/add-farewell/'))).toBe(true)
        expect(changed).toContain('openspec/changes/add-farewell/proposal.md')

        const status = loopfab(repository, ['status', 'add-farewell'])
        expect(status.status).toBe(0)
        expect(status.stdout).toContain('stage: spec')
        expect(status.stdout).toContain('final review: not requested')

        rmSync(join(repository, 'add-farewell.md'))
        git('merge', '--ff-only', '--quiet', 'loopfab/spec/add-farewell')
        const check = `node -e "import('./greet.mjs').then(({ farewell }) => { if (farewell('Ada') !== 'Goodbye, Ada!') process.exit(1) })"`
        const built = loopfab(repository, ['build', 'openspec/changes/add-farewell', '--check', check, ...dnsFlags()])

        expect(built.stderr).toBe('')
        expect(built.stdout).toMatch(/^published loopfab\/build\/add-farewell at [0-9a-f]{40}/m)
        expect(built.status).toBe(0)
        const touched = git('diff', '--name-only', 'HEAD', 'loopfab/build/add-farewell').split('\n')
        expect(touched).toContain('greet.mjs')
        expect(touched.filter((path) => path.startsWith('openspec/')).every((path) => path.endsWith('/tasks.md'))).toBe(
            true,
        )

        const verified = loopfab(repository, ['verify', 'add-farewell', '--acceptance', ACCEPTANCE, ...dnsFlags()])
        const verdicts = summaryOf(verified.stdout)

        expect(verified.stderr).toBe('')
        expect(verdicts).toMatch(/^verify add-farewell: passed$/m)
        expect(verdicts).toMatch(/^\[pass\] .+ \(sc:[0-9a-f]{8}\)$/m)
        expect(verdicts).toMatch(/^tests: loopfab\/verify\/add-farewell [0-9a-f]{40}$/m)
        expect(verified.status).toBe(0)
        expect(git('merge-base', '--is-ancestor', 'loopfab/build/add-farewell', 'loopfab/verify/add-farewell')).toBe('')

        const verifyStatus = loopfab(repository, ['status'])
        expect(verifyStatus.stdout).toMatch(/^verify\tadd-farewell\tfinished\tpassed$/m)
    }, 3_600_000)
})

describe.skipIf(!isEnabled)('loopfab run against real microVMs', () => {
    it('runs the feature workflow from issue to built change', (context) => {
        requireApi()
        const { repository, git } = specFixture(context)
        const answers = join(temporaryDirectory(context), 'answers.txt')
        write('/', answers, 'No further constraints. Choose the simplest option and record it as an assumption.\n')
        const check = `node -e "import('./greet.mjs').then(({ farewell }) => { if (farewell('Ada') !== 'Goodbye, Ada!') process.exit(1) })"`
        const args = ['run', 'feature', 'add-farewell.md', '--check', check, '--acceptance', ACCEPTANCE, ...dnsFlags()]
        let result = loopfab(repository, args)

        for (let round = 0; round < 3 && result.status === 5; round += 1) {
            result = loopfab(repository, [...args, '--answers', answers])
        }

        expect(result.stderr).toBe('')
        expect(result.stdout).toMatch(
            /^step archive \(archive\): archived loopfab\/build\/add-farewell at [0-9a-f]{40}/m,
        )
        expect(result.stdout).toMatch(/^workflow feature done$/m)
        expect(result.status).toBe(0)
        expect(git('merge-base', '--is-ancestor', 'loopfab/spec/add-farewell', 'loopfab/build/add-farewell')).toBe('')
        const touched = git('diff', '--name-only', 'loopfab/spec/add-farewell', 'loopfab/build/add-farewell').split(
            '\n',
        )
        expect(touched).toContain('greet.mjs')
        expect(git('log', '-1', '--format=%s', 'loopfab/build/add-farewell')).toBe('loopfab archive: add-farewell')
        const files = git('ls-tree', '-r', '--name-only', 'loopfab/build/add-farewell', 'openspec').split('\n')
        expect(files.some((path) => path.startsWith('openspec/changes/add-farewell/'))).toBe(false)
        expect(files.some((path) => /^openspec\/changes\/archive\/\d{4}-\d{2}-\d{2}-add-farewell\//.test(path))).toBe(
            true,
        )
        expect(files.some((path) => /^openspec\/specs\/[^/]+\/spec\.md$/.test(path))).toBe(true)

        const status = loopfab(repository, ['status', 'add-farewell'])
        expect(status.status).toBe(0)
        expect(status.stdout).toContain('workflow: feature')
        expect(status.stdout).toMatch(/^step 3: verify \(verify\) /m)
        expect(status.stdout).toMatch(/^step \d+: review \(review\) (clean|findings|incomplete);/m)
        expect(git('rev-parse', '--verify', 'loopfab/verify/add-farewell')).toMatch(/^[0-9a-f]{40}$/)
        const progress = JSON.parse(git('show', 'refs/loopfab/runs/feature-review-1/add-farewell:files/progress.json'))
        expect(progress.conformance).toMatchObject({ status: 'complete' })
    }, 3_600_000)
})

describe.skipIf(!isEnabled)('loopfab review against real microVMs', () => {
    it('reports a seeded bug in a published build', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        const recorded = loopfab(repository, ['build', 'answer.md', '--check', 'node --test', ...QUOTA_URL], QUOTA_API)

        expect(recorded.status).toBe(3)

        git('switch', '--quiet', '-c', 'loopfab/build/answer')
        write(
            repository,
            'src/total.mjs',
            `export const total = (items) => {
    let sum = 0
    for (let index = 0; index <= items.length; index++) {
        sum += items[index].price
    }
    return sum
}
`,
        )
        git('add', '.')
        git('commit', '-m', 'add total')
        git('switch', '--quiet', '-')

        const reviewed = loopfab(repository, ['review', 'answer', ...dnsFlags()])

        expect(reviewed.stderr).toBe('')
        expect(reviewed.status).toBe(4)
        expect(summaryOf(reviewed.stdout)).toMatch(/^review answer: \d+ finding\(s\), 1 group\(s\), effort solo\+\n/m)
        expect(summaryOf(reviewed.stdout)).toMatch(/^\[answer\] - \[\w+ \w+\] src\/total\.mjs:\d+(-\d+)?: /m)

        const again = loopfab(repository, ['review', 'answer', ...dnsFlags()])

        expect(again.status).toBe(4)
        expect(summaryOf(again.stdout)).toBe(summaryOf(reviewed.stdout))
        expect(loopfab(repository, ['status', 'answer']).stdout).toContain('stage: review\nstatus: finished\n')
    }, 1_800_000)
    it('leads a review, runs the lens of a tagged rule and judges the findings', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        write(
            repository,
            '.loopfab/review/rules/secrets.md',
            "---\npaths: ['src/**']\ntags: [security]\ndescription: Secrets never reach logs.\n---\nNever write tokens, passwords or API keys to logs.\n",
        )
        git('add', '.')
        git('commit', '-m', 'add review rule')
        const recorded = loopfab(repository, ['build', 'answer.md', '--check', 'node --test', ...QUOTA_URL], QUOTA_API)

        expect(recorded.status).toBe(3)

        git('switch', '--quiet', '-c', 'loopfab/build/answer')
        write(
            repository,
            'src/cart/total.mjs',
            `export const total = (items) => {
    let sum = 0
    for (let index = 0; index <= items.length; index++) {
        sum += items[index].price
    }
    return sum
}
`,
        )
        write(
            repository,
            'src/auth/login.mjs',
            `export const login = async (user, password, fetchToken) => {
    const token = await fetchToken(user, password)
    console.log('login', user, token)
    return token
}
`,
        )
        git('add', '.')
        git('commit', '-m', 'add total and login')
        git('switch', '--quiet', '-')

        const reviewed = loopfab(repository, ['review', 'answer', '--effort', 'led', ...dnsFlags()])

        expect(reviewed.stderr).toBe('')
        expect(reviewed.status).toBe(4)
        expect(summaryOf(reviewed.stdout)).toMatch(/^review answer: \d+ finding\(s\), \d+ group\(s\), effort led\n/m)
        expect(summaryOf(reviewed.stdout)).toMatch(/^\[answer\] - \[\w+ \w+.*\] src\/cart\/total\.mjs:\d+(-\d+)?: /m)
        expect(summaryOf(reviewed.stdout)).toMatch(/^\[answer\] - \[\w+ \w+.*\] src\/auth\/login\.mjs:\d+(-\d+)?: /m)
        expect(summaryOf(reviewed.stdout)).toMatch(/^verdict: incorrect$/m)

        const status = loopfab(repository, ['status', 'answer']).stdout

        expect(status).toContain('stage: review\nstatus: finished\n')
        expect(status).toContain('grouping: lead\n')
        expect(status).toMatch(/^lens security: done, 1 round\(s\), files: .*, rules: secrets$/m)
    }, 1_800_000)
})
