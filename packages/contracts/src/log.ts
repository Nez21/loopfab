import { Schema } from 'effect'

import { WorkItemId } from './work-item.ts'

const isWorkItemId = Schema.is(WorkItemId)

export const logInputProblem = (id: string, entry: string): string | undefined =>
    isWorkItemId(id) ? (/[\r\n]/.test(entry) ? 'entry contains a newline' : undefined) : 'invalid work item ID'
