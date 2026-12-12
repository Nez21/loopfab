import { matchesGlob, posix } from 'node:path'

import { Schema } from 'effect'

import { reviewedFiles } from './grouping.ts'
import type { FileDecision } from './model.ts'

export const EFFORT_MODES = ['auto', 'solo', 'led'] as const
export type EffortMode = (typeof EFFORT_MODES)[number]

const EFFORT_TIERS = ['none', 'solo', 'solo+', 'led', 'large'] as const
export const EffortTier = Schema.Literals(EFFORT_TIERS)
export type EffortTier = typeof EffortTier.Type

type RiskSignal = 'tests' | 'spec' | 'sensitive'

export interface EffortSettings {
    readonly mode: EffortMode
    readonly sensitive: readonly string[]
}

export interface Effort {
    readonly tier: EffortTier
    readonly lines: number
    readonly files: number
    readonly areas: number
    readonly signals: readonly RiskSignal[]
    readonly forced: boolean
}

export const DEFAULT_EFFORT: EffortSettings = { mode: 'auto', sensitive: [] }

const SOLO = { lines: 200, files: 5, areas: 1 }
const SOLO_PLUS = { lines: 800, files: 20 }
const LED = { lines: 4000, files: 80 }

const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?)\//s
const TEST_FILE = /^(?:test[_-].+|.+(?:[._-]test|\.spec|_spec)\..+)$/s

const isTest = (path: string) => TEST_DIRECTORY.test(path) || TEST_FILE.test(posix.basename(path))

export const areaOf = (path: string) => {
    const directory = posix.dirname(path)

    return directory === '.' ? directory : directory.split('/').slice(0, 2).join('/')
}

const sizedTier = (lines: number, files: number, areas: number): EffortTier => {
    if (lines <= SOLO.lines && files <= SOLO.files && areas <= SOLO.areas) {
        return 'solo'
    }

    if (lines <= SOLO_PLUS.lines && files <= SOLO_PLUS.files) {
        return 'solo+'
    }

    return lines <= LED.lines && files <= LED.files ? 'led' : 'large'
}

const RAISED: Partial<Record<EffortTier, EffortTier>> = { solo: 'solo+', 'solo+': 'led' }

export const chooseEffort = (
    decisions: readonly FileDecision[],
    settings: EffortSettings,
    hasSpecChange: boolean,
): Effort => {
    const reviewed = reviewedFiles(decisions).map(({ file }) => file)
    const lines = reviewed.reduce((total, file) => total + file.lines, 0)
    const areas = new Set(reviewed.map((file) => areaOf(file.path))).size
    const signals: RiskSignal[] = [
        ...(reviewed.some((file) => file.status !== 'added' && isTest(file.path)) ? ['tests' as const] : []),
        ...(hasSpecChange && areas >= 2 ? ['spec' as const] : []),
        ...(reviewed.some((file) => settings.sensitive.some((pattern) => matchesGlob(file.path, pattern)))
            ? ['sensitive' as const]
            : []),
    ]
    const measured = { lines, files: reviewed.length, areas, signals }

    if (reviewed.length === 0) {
        return { ...measured, tier: 'none', forced: false }
    }

    if (settings.mode === 'solo') {
        return { ...measured, tier: 'solo', forced: true }
    }

    const sized = sizedTier(lines, reviewed.length, areas)

    if (settings.mode === 'led') {
        return { ...measured, tier: sized === 'large' ? 'large' : 'led', forced: true }
    }

    return { ...measured, tier: signals.length > 0 ? (RAISED[sized] ?? sized) : sized, forced: false }
}

export const isSoloTier = (tier: EffortTier) => tier === 'solo' || tier === 'solo+'

export const roundsFor = (tier: EffortTier, configured: number) =>
    tier === 'solo' || tier === 'large' ? 1 : configured
