import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { repositoryFixture, write } from './fixture.ts'

const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url))
const isEnabled = process.env['LOOPFAB_CLI_SMOKE'] === '1'

const loopfab = (cwd: string, args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    spawnSync(process.execPath, [MAIN, 'run', ...args], {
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
        const missing = ['LOOPFAB_MODEL', 'LOOPFAB_AGENT_IMAGE', 'OPENAI_API_KEY'].filter(
            (name) => (process.env[name] ?? '') === '',
        )

        if (missing.length > 0) {
            throw new Error(`Set ${missing.join(', ')} for the CLI smoke`)
        }

        const { repository, git } = fixture(context)
        const result = loopfab(repository, ['answer.md', '--check', 'node --test', ...dnsFlags()])

        expect(result.stderr).toBe('')
        expect(result.status).toBe(0)
        expect(result.stdout).toMatch(/^published loopfab\/answer at [0-9a-f]{40}\n/)
        expect(git('show', 'loopfab/answer:answer.txt').trim()).toBe('correct')
        expect(git('rev-parse', 'loopfab/answer^')).toBe(git('rev-parse', 'HEAD'))
        expect(git('rev-list', '--count', 'HEAD..loopfab/answer')).toBe('1')

        const runs = join(repository, '.git', 'loopfab', 'runs')
        const [run] = readdirSync(runs)
        const outcome = JSON.parse(readFileSync(join(runs, run ?? '', 'outcome.json'), 'utf8'))
        expect(outcome._tag).toBe('published')
        expect(outcome.checks.at(-1)).toMatchObject({ exitCode: 0 })
    }, 600_000)

    it('ends as quota when the API answers 429', (context) => {
        const image = process.env['LOOPFAB_AGENT_IMAGE']

        if (!image) {
            throw new Error('Set LOOPFAB_AGENT_IMAGE for the CLI smoke')
        }

        const { repository, git } = fixture(context)
        const result = loopfab(
            repository,
            ['answer.md', '--check', 'node --test', '--base-url', 'https://httpbin.org/status/429?x=', ...dnsFlags()],
            { OPENAI_API_KEY: 'not-a-real-key', LOOPFAB_MODEL: 'any' },
        )

        expect(result.status).toBe(3)
        expect(result.stdout).toMatch(/^quota\n/)
        expect(git('branch', '--list', 'loopfab/answer')).toBe('')
    }, 600_000)
})
