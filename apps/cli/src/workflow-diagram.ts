import { DONE, KIND_TRAITS, STOP, isGate, isScript, isTool, kindOf } from './workflow.ts'
import type { StepKind, Workflow, WorkflowStep } from './workflow.ts'

export const DIAGRAM_THEMES = ['auto', 'light', 'dark'] as const

export type DiagramTheme = (typeof DIAGRAM_THEMES)[number]

type Look = StepKind | 'terminal' | 'back' | 'user'

interface Colours {
    readonly fill: string
    readonly stroke: string
    readonly text: string
}

const LIGHT: Record<Look, Colours> = {
    spec: { fill: '#e0e7ff', stroke: '#4f46e5', text: '#1e1b4b' },
    build: { fill: '#e0f2fe', stroke: '#0284c7', text: '#082f49' },
    review: { fill: '#f3e8ff', stroke: '#9333ea', text: '#3b0764' },
    verify: { fill: '#ccfbf1', stroke: '#0d9488', text: '#042f2e' },
    approval: { fill: '#fef3c7', stroke: '#d97706', text: '#451a03' },
    archive: { fill: '#dcfce7', stroke: '#16a34a', text: '#052e16' },
    script: { fill: '#ffe4e6', stroke: '#e11d48', text: '#4c0519' },
    terminal: { fill: '#e2e8f0', stroke: '#475569', text: '#0f172a' },
    back: { fill: '#f8fafc', stroke: '#94a3b8', text: '#334155' },
    user: { fill: '#fef3c7', stroke: '#d97706', text: '#451a03' },
}

const DARK: Record<Look, Colours> = {
    spec: { fill: '#312e81', stroke: '#818cf8', text: '#e0e7ff' },
    build: { fill: '#0c4a6e', stroke: '#38bdf8', text: '#e0f2fe' },
    review: { fill: '#581c87', stroke: '#c084fc', text: '#f3e8ff' },
    verify: { fill: '#134e4a', stroke: '#2dd4bf', text: '#ccfbf1' },
    approval: { fill: '#78350f', stroke: '#fbbf24', text: '#fef3c7' },
    archive: { fill: '#14532d', stroke: '#4ade80', text: '#dcfce7' },
    script: { fill: '#881337', stroke: '#fb7185', text: '#ffe4e6' },
    terminal: { fill: '#334155', stroke: '#cbd5e1', text: '#f8fafc' },
    back: { fill: '#1e293b', stroke: '#64748b', text: '#cbd5e1' },
    user: { fill: '#78350f', stroke: '#fbbf24', text: '#fef3c7' },
}

const PAGE = {
    light: { background: '#ffffff', line: '#334155', text: '#0f172a', label: '#f1f5f9' },
    dark: { background: '#0f172a', line: '#94a3b8', text: '#e2e8f0', label: '#1e293b' },
} as const

const themeLines = (theme: DiagramTheme) => {
    if (theme === 'auto') {
        return []
    }

    const page = PAGE[theme]

    return [
        '---',
        'config:',
        '  theme: base',
        '  themeVariables:',
        `    darkMode: ${theme === 'dark'}`,
        `    background: "${page.background}"`,
        `    lineColor: "${page.line}"`,
        `    textColor: "${page.text}"`,
        `    primaryTextColor: "${page.text}"`,
        `    edgeLabelBackground: "${page.label}"`,
        '    dropShadow: "none"',
        '---',
    ]
}

const stepOf = (workflow: Workflow, name: string) =>
    Object.hasOwn(workflow.steps, name) ? workflow.steps[name] : undefined

const targetsOf = (workflow: Workflow, name: string) => [
    ...new Set(Object.values(stepOf(workflow, name)?.on ?? {}).filter((target) => target !== STOP)),
]

const successPath = (workflow: Workflow): readonly string[] | undefined => {
    const path: string[] = []
    let current: string | undefined = workflow.start

    while (current !== undefined && current !== DONE && !path.includes(current)) {
        path.push(current)
        const step = stepOf(workflow, current)
        current = step?.on?.[KIND_TRAITS[kindOf(step)].success]
    }

    return current === DONE ? [...path, DONE] : undefined
}

const shortestPath = (workflow: Workflow): readonly string[] | undefined => {
    const seen = new Set([workflow.start])
    let paths: readonly (readonly string[])[] = [[workflow.start]]

    while (paths.length > 0) {
        const longer = paths.flatMap((path) => targetsOf(workflow, path.at(-1)!).map((target) => [...path, target]))
        const found = longer.find((path) => path.at(-1) === DONE)

        if (found !== undefined) {
            return found
        }

        paths = longer.filter((path) => {
            const last = path.at(-1)!
            const isNew = !seen.has(last)
            seen.add(last)

            return isNew
        })
    }

    return undefined
}

const keyOf = (from: string, target: string) => `${from} ${target}`

// Without the routes to a step the walk is still inside, no arrows can form a loop.
const walk = (workflow: Workflow, main: readonly string[]) => {
    const order: string[] = []
    const inside = new Set<string>()
    const back = new Set<string>()

    const visit = (name: string) => {
        order.push(name)
        inside.add(name)
        const next = main[main.indexOf(name) + 1]
        const targets = targetsOf(workflow, name).toSorted(
            (left, right) => Number(right === next) - Number(left === next),
        )

        for (const target of targets) {
            if (inside.has(target)) {
                back.add(keyOf(name, target))
            } else if (target !== DONE && !order.includes(target)) {
                visit(target)
            }
        }

        inside.delete(name)
    }

    visit(workflow.start)
    const reached = new Set(order)

    for (const name of Object.keys(workflow.steps)) {
        if (!order.includes(name)) {
            visit(name)
        }
    }

    return { order, reached, back }
}

const escapeText = (text: string) => text.replaceAll(/[^\w ./*-]/gu, (character) => `#${character.codePointAt(0)};`)

const SHOWN_PATHS = 2
const SHOWN_COMMAND = 40

const commandLabel = (command: string) => {
    const [first = '', ...rest] = command.trim().split('\n')
    const characters = [...first.trim()]
    const isLong = characters.length > SHOWN_COMMAND

    return `${escapeText(characters.slice(0, SHOWN_COMMAND).join(''))}${isLong || rest.length > 0 ? ' …' : ''}`
}

const detailsOf = (name: string, step: WorkflowStep, canAsk: boolean): readonly string[] => {
    const kind = kindOf(step)

    if (isGate(step)) {
        const paths = step.when?.paths ?? []
        const more = paths.length > SHOWN_PATHS ? [`${paths.length - SHOWN_PATHS} more`] : []
        const shown = [...paths.slice(0, SHOWN_PATHS).map((path) => escapeText(path)), ...more]

        return [...(name === kind ? [] : [kind]), ...(shown.length > 0 ? [`only for ${shown.join(', ')}`] : [])]
    }

    if (isTool(step)) {
        return name === kind ? [] : [kind]
    }

    const limit = step.maxRuns === undefined ? [] : [`max runs ${step.maxRuns}`]

    if (isScript(step)) {
        return [...(name === kind ? [] : [kind]), commandLabel(step.script), ...limit]
    }

    const isRevision = step.feedback === true

    return [
        ...(name === kind && !isRevision ? [] : [isRevision ? `${kind} + feedback` : kind]),
        ...limit,
        ...(canAsk && isRevision ? ['may ask you'] : []),
    ]
}

const isRevisionStep = (step: WorkflowStep) => 'feedback' in step && step.feedback === true

// Step names have no underscore, and the prefix keeps words such as `end`, which Mermaid reserves, out of the IDs.
const nodeOf = (target: string) => (target === DONE || target === STOP ? target : `step_${target.replaceAll('-', '_')}`)

export const diagramLines = (
    workflow: Workflow,
    options: { readonly theme: DiagramTheme; readonly maxQuestionRounds: number },
): string[] => {
    const main = successPath(workflow) ?? shortestPath(workflow) ?? []
    const { order, reached, back } = walk(workflow, main)
    const mainRoutes = new Set(main.slice(1).map((target, index) => keyOf(main[index]!, target)))
    const nodes: string[] = []
    const mainArrows: string[] = []
    const arrows: string[] = []
    const looks = new Map<Look, string[]>()
    const ends = new Set<string>()
    let backs = 0
    let users = 0

    const addNode = (id: string, shape: string, look: Look) => {
        nodes.push(`${id}${shape}`)
        looks.set(look, [...(looks.get(look) ?? []), id])
    }

    addNode('start', '(["start"])', 'terminal')
    mainArrows.push(`start ${main.length > 0 ? '==>' : '-.->'} ${nodeOf(workflow.start)}`)

    for (const name of order) {
        const step = workflow.steps[name]!
        const kind = kindOf(step)
        const canAsk = KIND_TRAITS[kind].canAsk && options.maxQuestionRounds > 0
        const id = nodeOf(name)

        const text = [
            `<b>${name}</b>`,
            ...detailsOf(name, step, canAsk),
            ...(reached.has(name) ? [] : ['not reachable']),
        ].join('<br/>')

        addNode(id, isGate(step) ? `{{"${text}"}}` : `["${text}"]`, kind)

        const routes = Map.groupBy(Object.entries(step.on ?? {}), ([, target]) => target)

        for (const [target, outcomes] of routes) {
            const label = routes.size > 1 ? `|"${outcomes.map(([outcome]) => outcome).join('<br/>')}"|` : ''
            const key = keyOf(name, target)

            if (back.has(key)) {
                backs += 1
                addNode(`back_${backs}`, `(["↩ ${target}"])`, 'back')
                arrows.push(`${id} -.->${label} back_${backs}`)
            } else if (mainRoutes.has(key)) {
                mainArrows.push(`${id} ==>${label} ${nodeOf(target)}`)
            } else {
                arrows.push(`${id} -.->${label} ${nodeOf(target)}`)
            }

            if (target === DONE || target === STOP) {
                ends.add(target)
            }
        }

        if (!canAsk || isRevisionStep(step)) {
            continue
        }

        users += 1
        addNode(`user_${users}`, '[/"you"/]', 'user')
        arrows.push(`${id} <-.->|"questions / answers"| user_${users}`)
    }

    for (const end of ends) {
        addNode(end, `(["${end}"])`, 'terminal')
    }

    const colours = options.theme === 'dark' ? DARK : LIGHT

    const styles = [...looks].flatMap(([look, ids]) => {
        const { fill, stroke, text } = colours[look]
        const dashes = look === 'back' ? ',stroke-dasharray:4 3' : ''

        return [
            `classDef ${look} fill:${fill},stroke:${stroke},color:${text}${dashes}`,
            `class ${ids.join(',')} ${look}`,
        ]
    })

    return [
        ...themeLines(options.theme),
        'flowchart TD',
        ...[...nodes, ...mainArrows, ...arrows, ...styles].map((line) => `    ${line}`),
    ]
}
