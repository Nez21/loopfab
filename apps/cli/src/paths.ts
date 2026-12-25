export type PathGroups = Readonly<Record<string, readonly string[]>>

const AGENT_SKILLS = 'agent-skills'

// Codex offers the skills in these folders to every agent of a run, so a build could steer its own reviewers.
// The exact names catch a link in place of the parent folder, which Codex follows.
const BUILT_IN_GROUPS: PathGroups = {
    [AGENT_SKILLS]: ['.agents', '.agents/skills/', '.codex', '.codex/skills/'],
}

const GROUP_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const isReference = (entry: string) => entry.startsWith('@') && !entry.includes('/')

const groupsOf = (configured: PathGroups | undefined) => new Map(Object.entries({ ...BUILT_IN_GROUPS, ...configured }))

export const pathGroupProblems = (configured: PathGroups): readonly string[] =>
    Object.entries(configured).flatMap(([name, entries]) => [
        ...(GROUP_NAME.test(name)
            ? []
            : [`paths.${name}: a group name has only lowercase letters, digits and single hyphens`]),
        ...entries
            .filter((entry) => isReference(entry))
            .map((entry) => `paths.${name}: a group cannot refer to another group (${entry})`),
    ])

export const resolvePaths = (setting: string, entries: readonly string[], configured: PathGroups | undefined) => {
    const groups = groupsOf(configured)
    const known = groups
        .keys()
        .toArray()
        .toSorted((left, right) => left.localeCompare(right))
        .join(', ')
    const problems = entries
        .filter((entry) => isReference(entry) && !groups.has(entry.slice(1)))
        .map((entry) => `${setting}: no path group named ${entry} (groups: ${known})`)
    const paths = entries.flatMap((entry) => (isReference(entry) ? (groups.get(entry.slice(1)) ?? []) : [entry]))

    return { paths, problems }
}

export const agentSkillPaths = (configured: PathGroups | undefined): readonly string[] =>
    groupsOf(configured).get(AGENT_SKILLS) ?? []
