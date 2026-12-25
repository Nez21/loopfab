import { Schema, SchemaIssue } from 'effect'

export const Seconds = Schema.Int.check(Schema.isGreaterThan(0))
export const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const Text = Schema.String.check(Schema.isMinLength(1))
const Positive = Schema.Int.check(Schema.isGreaterThan(0))
export const VmSize = {
    cpus: Schema.optionalKey(Positive),
    memoryMib: Schema.optionalKey(Positive),
}

export const HostPort = Schema.String.check(
    Schema.isPattern(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*:([1-9]\d{0,4})$/),
)

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

const describeIssue = (issue: { readonly message: string; readonly path?: readonly unknown[] }) => {
    const path = (issue.path ?? []).map((segment) =>
        String(typeof segment === 'object' && segment !== null && 'key' in segment ? segment.key : segment),
    )

    return path.length === 0 ? issue.message : `${path.join('.')}: ${issue.message}`
}

export const describeIssues = (issue: SchemaIssue.Issue) => formatIssues(issue).issues.map(describeIssue).join('; ')
