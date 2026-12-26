export const CASE_STATES = ['error', 'failure', 'skipped', 'pass'] as const

type CaseState = (typeof CASE_STATES)[number]

export interface TestCase {
    readonly name: string
    readonly state: CaseState
    readonly message?: string
}

export interface TokenResult {
    readonly state: CaseState
    readonly message?: string
}

interface Element {
    readonly name: string
    readonly attributes: ReadonlyMap<string, string>
    readonly children: Element[]
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const MAX_CODE_POINT = 1_114_111

const codePointOf = (entity: string) =>
    entity.startsWith('#x') || entity.startsWith('#X')
        ? Number.parseInt(entity.slice(2), 16)
        : Math.trunc(Number(entity.slice(1)))

const decodeEntities = (text: string) =>
    text.replaceAll(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
        if (!entity.startsWith('#')) {
            return ENTITIES[entity] ?? whole
        }

        const codePoint = codePointOf(entity)

        return codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : whole
    })

const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

const attributesOf = (text: string) =>
    new Map(text.matchAll(ATTRIBUTE).map((match) => [match[1] ?? '', decodeEntities(match[2] ?? match[3] ?? '')]))

const SKIPPED_SECTIONS = [
    ['<!--', '-->'],
    ['<![CDATA[', ']]>'],
    ['<?', '?>'],
    ['<!', '>'],
] as const

const skipSection = (xml: string, at: number) => {
    for (const [open, close] of SKIPPED_SECTIONS) {
        if (xml.startsWith(open, at)) {
            const end = xml.indexOf(close, at + open.length)

            return end === -1 ? undefined : end + close.length
        }
    }

    return at
}

const tagEnd = (xml: string, from: number) => {
    let quote: string | undefined

    for (let at = from; at < xml.length; at += 1) {
        const character = xml[at]

        if (quote === undefined && character === '>') {
            return at
        }

        if (quote === undefined && (character === '"' || character === "'")) {
            quote = character
        } else if (character === quote) {
            quote = undefined
        }
    }

    return -1
}

const parseElements = (xml: string): Element | undefined => {
    const root: Element = { name: '', attributes: new Map(), children: [] }
    const stack = [root]
    let at = xml.indexOf('<')

    while (at !== -1) {
        const skipped = skipSection(xml, at)

        if (skipped === undefined) {
            return undefined
        }

        if (skipped !== at) {
            at = xml.indexOf('<', skipped)
            continue
        }

        const end = tagEnd(xml, at)

        if (end === -1) {
            return undefined
        }

        const tag = xml.slice(at + 1, end)

        if (tag.startsWith('/')) {
            const closed = stack.pop()

            if (closed === undefined || stack.length === 0 || closed.name !== tag.slice(1).trim()) {
                return undefined
            }
        } else {
            const isSelfClosing = tag.endsWith('/')
            const body = isSelfClosing ? tag.slice(0, -1) : tag
            const name = /^[\w:.-]+/.exec(body)?.[0]

            if (name === undefined) {
                return undefined
            }

            const element: Element = { name, attributes: attributesOf(body.slice(name.length)), children: [] }
            stack.at(-1)?.children.push(element)

            if (!isSelfClosing) {
                stack.push(element)
            }
        }

        at = xml.indexOf('<', end + 1)
    }

    return stack.length === 1 ? root : undefined
}

const testCasesOf = (element: Element): readonly Element[] =>
    element.name === 'testcase' ? [element] : element.children.flatMap((child) => testCasesOf(child))

const caseOf = (element: Element): TestCase => {
    const outcome = CASE_STATES.find(
        (state) => state !== 'pass' && element.children.some((child) => child.name === state),
    )
    const child = element.children.find((candidate) => candidate.name === outcome)
    const message = child?.attributes.get('message') ?? child?.attributes.get('type')

    return {
        name: element.attributes.get('name') ?? '',
        state: outcome ?? 'pass',
        ...(message !== undefined && message.trim() !== '' && { message }),
    }
}

export const readJunit = (xml: string): readonly TestCase[] | undefined => {
    const root = parseElements(xml)
    const top = root?.children.find((child) => child.name === 'testsuites' || child.name === 'testsuite')

    return top === undefined ? undefined : testCasesOf(top).map((element) => caseOf(element))
}

const TOKEN = /\[(sc:[\da-f]{8})\]/g

export const tokenOf = (name: string): string | undefined => name.matchAll(TOKEN).toArray().at(-1)?.[1]

const rank = (state: CaseState) => CASE_STATES.indexOf(state)

export const resultsByToken = (cases: readonly TestCase[]): ReadonlyMap<string, TokenResult> => {
    const results = new Map<string, TokenResult>()

    for (const testCase of cases) {
        const token = tokenOf(testCase.name)
        const current = token === undefined ? undefined : results.get(token)

        if (token !== undefined && (current === undefined || rank(testCase.state) < rank(current.state))) {
            results.set(token, {
                state: testCase.state,
                ...(testCase.message !== undefined && { message: testCase.message }),
            })
        }
    }

    return results
}

const isFailing = (testCase: TestCase) => testCase.state === 'error' || testCase.state === 'failure'

export const hasFailingCase = (cases: readonly TestCase[]) => cases.some((testCase) => isFailing(testCase))

export const failuresWithoutToken = (cases: readonly TestCase[]): readonly TestCase[] =>
    cases.filter((testCase) => isFailing(testCase) && tokenOf(testCase.name) === undefined)
