import { DECLARATION } from './declaration.ts'
import type { AcceptanceItem } from './plan.ts'
import type { ItemVerdict } from './verdict.ts'

const itemBlock = (item: AcceptanceItem) =>
    [`### [${item.id}] ${item.capability}: ${item.requirement} / ${item.scenario}`, '', item.text.trim()].join('\n')

export const writePrompt = (items: readonly AcceptanceItem[], paths: readonly string[], command: string) =>
    [
        'Write acceptance tests for the scenarios below. The code that should satisfy them is already in the workspace; do not change it.',
        '',
        'Rules:',
        `- Add new test files only, at paths matching: ${paths.join(', ')}. Do not modify, delete or rename any existing file, and do not add runner configuration, setup files or package manifests.`,
        '- Write one test per scenario and put its token, for example `[sc:0123abcd]`, in the name of that test itself, not in a surrounding group. Use exactly one token per test.',
        "- Take every expected value from the scenario's THEN lines. Do not copy behaviour from the implementation into an assertion.",
        '- Do not mark a test as skipped, todo or expected to fail.',
        `- If a scenario cannot be checked by an automated test run offline with the command below, for example because it needs a real model, a network service or a person, write no test for it. Instead add a line \`- [sc:0123abcd] reason\` to \`${DECLARATION}\`, one line per scenario, saying why.`,
        `- The tests will be run with \`${command}\`, which receives the test files in $LOOPFAB_TEST_FILES and writes JUnit XML to $LOOPFAB_JUNIT. You may run it to check your tests.`,
        '',
        '## Scenarios',
        '',
        items.map((item) => itemBlock(item)).join('\n\n'),
    ].join('\n')

const REASONS: Readonly<Record<string, string>> = {
    missing: 'no test case carries this token',
    skipped: 'the test is skipped or todo',
    'passes-on-base': 'the test already passes on the code before the change, so it does not check the new behaviour',
    'base-unusable': 'the run on the code before the change gave no usable result for this test',
}

const reasonOf = (verdict: ItemVerdict) => REASONS[verdict.reason ?? verdict.verdict] ?? verdict.verdict

export const repairPrompt = (items: readonly AcceptanceItem[], verdicts: readonly ItemVerdict[]) => {
    const byId = new Map(items.map((item) => [item.id, item]))

    return [
        'Some acceptance tests need more work. Keep the earlier rules: add test files only, one token per test, expected values from the THEN lines.',
        '',
        ...verdicts.map((verdict) => {
            const item = byId.get(verdict.id)

            return `- [${verdict.id}] ${item?.scenario ?? ''}: ${reasonOf(verdict)}`
        }),
    ].join('\n')
}

export const rejectionPrompt = (detail: string, paths: readonly string[]) =>
    [
        `Your change was not accepted: ${detail}.`,
        `Only add new test files at paths matching: ${paths.join(', ')}. Restore any other file you changed.`,
    ].join('\n')
