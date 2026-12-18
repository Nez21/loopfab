import { reportTurn } from '@loopfab/attempt'
import type { ReportTurnInput } from '@loopfab/attempt'
import type { Schema } from 'effect'

export const INPUT = '/tmp/loopfab-review-input'

export const agentTurn = <Value extends Schema.Top & { readonly DecodingServices: never }>(
    input: ReportTurnInput,
    turn: Omit<Parameters<typeof reportTurn<Value>>[1], 'inputGuest'>,
) => reportTurn(input, { ...turn, inputGuest: INPUT })
