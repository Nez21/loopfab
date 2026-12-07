import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { TestContext } from 'vitest'

import type { ReviewPlanInput, SelectionSettings } from '../index.ts'

export type Files = Readonly<Record<string, string | Buffer | { readonly link: string } | undefined>>

const SETTINGS: SelectionSettings = { include: [], exclude: [], maxFileLines: 1500 }

export const lines = (count: number, prefix = 'line') =>
    Array.from({ length: count }, (_, index) => `${prefix} ${index}\n`).join('')

const BASE_FILES: Files = { 'README.md': 'readme\n' }

export function repositoryFixture(context: TestContext, files = BASE_FILES) {
    const repository = mkdtempSync(join(tmpdir(), 'loopfab-review-test-'))
    context.onTestFinished(() => rmSync(repository, { force: true, recursive: true }))

    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
    git('init', '--quiet', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.test')
    git('config', 'commit.gpgSign', 'false')

    const commit = (changes: Files) => {
        for (const [path, contents] of Object.entries(changes)) {
            const target = join(repository, path)
            rmSync(target, { force: true })

            if (contents === undefined) {
                continue
            }

            mkdirSync(dirname(target), { recursive: true })

            if (typeof contents === 'object' && 'link' in contents) {
                symlinkSync(contents.link, target)
            } else {
                writeFileSync(target, contents)
            }
        }

        git('add', '--all')
        git('commit', '--quiet', '--allow-empty', '-m', 'change')

        return git('rev-parse', 'HEAD')
    }

    const base = commit(files)
    const input = (head: string, selection: Partial<SelectionSettings> = {}): ReviewPlanInput => ({
        repository,
        base,
        head,
        selection: { ...SETTINGS, ...selection },
    })

    return { repository, base, git, commit, input }
}
