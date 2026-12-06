import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { repositoryFixture, write } from './fixture.ts'

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url))
const isEnabled = process.env['LOOPFAB_CLI_SMOKE'] === '1'

const loopfab = (cwd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    spawnSync(process.execPath, [MAIN, ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, ...env },
        timeout: 600_000,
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

describe.skipIf(!isEnabled)('loopfab run against real microVMs', () => {
    it('publishes one checked commit through the configured Responses API', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        const result = loopfab(repository, ['run', 'answer.md', '--check', 'node --test', ...dnsFlags()])

        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(/^published loopfab\/answer at [0-9a-f]{40}\nshow: loopfab status answer\n$/)
        expect(git('show', 'loopfab/answer:answer.txt').trim()).toBe('correct')
        expect(git('rev-parse', 'loopfab/answer^')).toBe(git('rev-parse', 'HEAD'))
        expect(git('rev-list', '--count', 'HEAD..loopfab/answer')).toBe('1')

        const progress = JSON.parse(git('show', 'refs/loopfab/runs/answer:files/progress.json'))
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
        const result = loopfab(repository, ['run', 'answer.md', '--check', check, ...dnsFlags()])

        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(/^published loopfab\/answer at [0-9a-f]{40} after [12] repairs?\n/)
        expect(git('show', 'loopfab/answer:answer.txt').trim()).toBe('mango')
    }, 900_000)

    it('continues a quota-paused run', (context) => {
        requireApi()
        const { repository, git } = fixture(context)
        const paused = loopfab(
            repository,
            ['run', 'answer.md', '--check', 'node --test', ...QUOTA_URL, ...dnsFlags()],
            QUOTA_API,
        )

        expect(paused.status).toBe(3)
        expect(paused.stdout).toContain('paused: rerun `loopfab run answer.md` to continue\n')
        expect(loopfab(repository, ['status']).stdout).toBe('answer\tpaused\tquota\n')

        const resumed = loopfab(repository, ['run', 'answer.md', '--check', 'node --test', ...dnsFlags()])

        expect(resumed.stderr).toBe('')
        expect(resumed.status).toBe(0)
        expect(git('show', 'loopfab/answer:answer.txt').trim()).toBe('correct')
        expect(loopfab(repository, ['run', 'answer.md', '--check', 'node --test']).status).toBe(2)
    }, 600_000)

    it('ends as quota when the API answers 429', (context) => {
        const image = process.env['LOOPFAB_AGENT_IMAGE']

        if (!image) {
            throw new Error('Set LOOPFAB_AGENT_IMAGE for the CLI smoke')
        }

        const { repository, git } = fixture(context)
        const result = loopfab(
            repository,
            ['run', 'answer.md', '--check', 'node --test', ...QUOTA_URL, ...dnsFlags()],
            QUOTA_API,
        )

        expect(result.status).toBe(3)
        expect(result.stdout).toMatch(/^quota\n/)
        expect(git('branch', '--list', 'loopfab/answer')).toBe('')
    }, 600_000)
})
