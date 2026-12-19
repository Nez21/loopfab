import { DECLARATION, PRESERVED } from './declaration.ts'
import { RULINGS } from './dispute.ts'
import type { Dispute, DisputeRecord } from './dispute.ts'
import type { AcceptanceItem } from './plan.ts'
import type { ItemVerdict } from './verdict.ts'

const itemBlock = (item: AcceptanceItem) =>
    [`### [${item.id}] ${item.capability}: ${item.requirement} / ${item.scenario}`, '', item.text.trim()].join('\n')

const retiredNote = (retired: readonly string[]) =>
    retired.length === 0
        ? []
        : [
              '',
              '## Retired test files',
              '',
              'These earlier test files test scenarios that the change removes, so they are deleted from the tests. If one of them also tests a scenario that still exists, write that test again in a new file; do not edit or restore the old file.',
              '',
              ...retired.map((path) => `- ${path}`),
          ]

export const writePrompt = (
    items: readonly AcceptanceItem[],
    paths: readonly string[],
    command: string,
    retired: readonly string[] = [],
) =>
    [
        'Write acceptance tests for the scenarios below. The code that should satisfy them is already in the workspace; do not change it.',
        '',
        'Rules:',
        `- Add new test files only, at paths matching: ${paths.join(', ')}. Do not modify, delete or rename any existing file, and do not add runner configuration, setup files or package manifests.`,
        '- Write one test per scenario and put its token, for example `[sc:0123abcd]`, in the name of that test itself, not in a surrounding group. Use exactly one token per test.',
        "- Take every expected value from the scenario's THEN lines. Do not copy behaviour from the implementation into an assertion.",
        '- Do not mark a test as skipped, todo or expected to fail.',
        `- If a scenario cannot be checked by an automated test run offline with the command below, for example because it needs a real model, a network service or a person, write no test for it. Instead add a line \`- [sc:0123abcd] reason\` to \`${DECLARATION}\`, one line per scenario, saying why.`,
        `- If a scenario only promises that existing behaviour stays the same, its test will already pass on the code before the change. Still write the test, and add a line \`- [sc:0123abcd] reason\` to \`${PRESERVED}\` naming the behaviour it keeps. Never declare a scenario that describes new behaviour this way.`,
        `- The tests will be run with \`${command}\`, which receives the test files in $LOOPFAB_TEST_FILES and writes JUnit XML to $LOOPFAB_JUNIT. You may run it to check your tests.`,
        '',
        '## Scenarios',
        '',
        items.map((item) => itemBlock(item)).join('\n\n'),
        ...retiredNote(retired),
    ].join('\n')

const REASONS: Readonly<Record<string, string>> = {
    missing: 'no test case carries this token',
    skipped: 'the test is skipped or todo',
    'passes-on-base': `the test already passes on the code before the change, so it does not check the new behaviour; if the scenario only keeps existing behaviour, declare it in ${PRESERVED} instead`,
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

interface DisputedTest {
    readonly path: string
    readonly source: string
}

export interface DisputeEvidence {
    readonly dispute: Dispute
    readonly item: AcceptanceItem
    readonly tests: readonly DisputedTest[]
    readonly failure: string
}

const evidenceBlock = ({ dispute, item, tests, failure }: DisputeEvidence) =>
    [
        itemBlock(item),
        '',
        `The builder quotes "${dispute.quote}" and says: ${dispute.reason}`,
        '',
        'Last failure:',
        '',
        '```',
        failure.trim() === '' ? '(no message)' : failure.trim(),
        '```',
        ...tests.flatMap((test) => ['', `Test file \`${test.path}\`:`, '', '```', test.source.trimEnd(), '```']),
    ].join('\n')

export const rulingPrompt = (evidence: readonly DisputeEvidence[]) =>
    [
        'A builder disputes the acceptance tests of the scenarios below. Judge each dispute from the scenario text, the test and the failure only. Do not change any file except the one named below.',
        '',
        `For each scenario, add one line \`- [sc:0123abcd] <ruling>: <reason>\` to \`${RULINGS}\`, where the ruling is one of:`,
        '- `test-wrong`: the test checks something the scenario does not say, or checks it wrongly.',
        '- `code-wrong`: the test matches the scenario and the code fails it. Choose this when unsure.',
        '- `spec-ambiguous`: the scenario can fairly be read in more than one way, and the test and the code each follow one reading.',
        '',
        '## Disputes',
        '',
        evidence.map((entry) => evidenceBlock(entry)).join('\n\n'),
    ].join('\n')

export const rewritePrompt = (base: string, items: readonly AcceptanceItem[], rulings: readonly DisputeRecord[]) => {
    const byId = new Map(items.map((item) => [item.id, item]))

    return [
        base,
        '',
        '## Earlier tests',
        '',
        'The workspace already holds the earlier acceptance tests for these scenarios. A review ruled the tests of the scenarios below wrong. Rewrite those tests to match the scenario text and keep the other tests as they are.',
        '',
        ...rulings.map((ruling) => `- [${ruling.id}] ${byId.get(ruling.id)?.scenario ?? ''}: ${ruling.reason}`),
    ].join('\n')
}
