import { describe, expect, it } from '@effect/vitest'

import { areaOf, chooseEffort, roundsFor } from '../effort.ts'
import type { EffortSettings } from '../effort.ts'
import type { ChangeStatus, FileDecision } from '../model.ts'

const AUTO: EffortSettings = { mode: 'auto', sensitive: [] }

const reviewed = (path: string, lines: number, status: ChangeStatus = 'modified'): FileDecision => ({
    _tag: 'reviewed',
    file: { path, status, mode: '100644', binary: false, lines },
    rules: [],
})

const many = (count: number, lines: number, directory = 'src') =>
    Array.from({ length: count }, (_, index) => reviewed(`${directory}/f${index}.ts`, lines))

describe('review effort', () => {
    it.each([
        { name: 'nothing reviewed', files: [], tier: 'none' },
        { name: 'small change in one area', files: many(5, 40), tier: 'solo' },
        { name: 'six files', files: many(6, 10), tier: 'solo+' },
        { name: 'over 200 lines', files: many(2, 101), tier: 'solo+' },
        { name: 'two areas', files: [reviewed('src/a.ts', 5), reviewed('lib/b.ts', 5)], tier: 'solo+' },
        { name: '800 lines', files: many(20, 40), tier: 'solo+' },
        { name: '21 files', files: many(21, 1), tier: 'led' },
        { name: '4000 lines', files: many(80, 50), tier: 'led' },
        { name: '81 files', files: many(81, 1), tier: 'large' },
        { name: 'over 4000 lines', files: many(2, 2001), tier: 'large' },
    ] as const)('picks $tier for $name', ({ files, tier }) => {
        expect(chooseEffort(files, AUTO, false).tier).toBe(tier)
    })

    it('counts areas by the first two directories', () => {
        expect(['a.ts', 'src/a.ts', 'packages/stations/review/src/a.ts'].map((path) => areaOf(path))).toEqual([
            '.',
            'src',
            'packages/stations',
        ])
        expect(
            chooseEffort(
                [reviewed('packages/stations/a/x.ts', 1), reviewed('packages/stations/b/y.ts', 1)],
                AUTO,
                false,
            ),
        ).toMatchObject({ tier: 'solo', lines: 2, files: 2, areas: 1 })
    })

    it.each([
        {
            name: 'an edited test',
            files: [reviewed('src/a.ts', 5), reviewed('src/__tests__/a.test.ts', 5)],
            spec: false,
            settings: AUTO,
            signals: ['tests'],
        },
        {
            name: 'a spec change across areas',
            files: [reviewed('src/a.ts', 5), reviewed('lib/b.ts', 5)],
            spec: true,
            settings: AUTO,
            signals: ['spec'],
        },
        {
            name: 'a sensitive file',
            files: [reviewed('src/auth/login.ts', 5)],
            spec: false,
            settings: { mode: 'auto', sensitive: ['src/auth/**'] },
            signals: ['sensitive'],
        },
    ] as const)('lists $name as a signal', ({ files, spec, settings, signals }) => {
        expect(chooseEffort(files, settings, spec).signals).toEqual(signals)
    })

    it('ignores new tests and spec changes in one area', () => {
        expect(chooseEffort([reviewed('src/a.test.ts', 5, 'added')], AUTO, true)).toMatchObject({
            tier: 'solo',
            signals: [],
        })
    })

    it('raises the tier once and not above led', () => {
        const settings: EffortSettings = { mode: 'auto', sensitive: ['**/*.ts'] }

        expect(chooseEffort([reviewed('src/a.test.ts', 5)], settings, false)).toMatchObject({
            tier: 'solo+',
            signals: ['tests', 'sensitive'],
        })
        expect(chooseEffort(many(6, 10, 'tests'), AUTO, false).tier).toBe('led')
        expect(chooseEffort(many(21, 1, 'tests'), AUTO, false).tier).toBe('led')
        expect(chooseEffort(many(81, 1, 'tests'), AUTO, false).tier).toBe('large')
    })

    it('forces solo and led but keeps the signals', () => {
        const big = many(60, 50, 'tests')

        expect(chooseEffort(big, { mode: 'solo', sensitive: [] }, false)).toMatchObject({
            tier: 'solo',
            forced: true,
            signals: ['tests'],
        })
        expect(chooseEffort(many(1, 1), { mode: 'led', sensitive: [] }, false)).toMatchObject({
            tier: 'led',
            forced: true,
        })
        expect(chooseEffort(many(81, 1), { mode: 'led', sensitive: [] }, false).tier).toBe('large')
        expect(chooseEffort([], { mode: 'solo', sensitive: [] }, false)).toMatchObject({ tier: 'none', forced: false })
    })

    it('runs one round in solo and large', () => {
        expect([roundsFor('solo', 3), roundsFor('solo+', 3), roundsFor('led', 3), roundsFor('large', 3)]).toEqual([
            1, 3, 3, 1,
        ])
    })
})
