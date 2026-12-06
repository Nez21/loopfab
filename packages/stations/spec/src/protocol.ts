import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { fromSandbox } from '@loopfab/attempt'
import { exportFile } from '@loopfab/sandbox'
import type { Vm } from '@loopfab/sandbox'
import { Effect, Schema } from 'effect'

export const protocolText = (limit: number) => Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(limit))

export const readProtocol = <Decoder extends Schema.ConstraintDecoder<unknown, never>>(
    vm: Vm,
    directory: string,
    file: string,
    schema: Decoder,
) => {
    const hostPath = join(directory, file)

    return exportFile(vm, { guestPath: `/tmp/${file}`, hostPath, maxBytes: 64 * 1024 }).pipe(
        Effect.map(() => ({ _tag: 'exported' as const })),
        Effect.catchTag('ExportRejected', ({ reason }) =>
            Effect.succeed({ _tag: reason === 'missing' ? ('missing' as const) : ('invalid' as const) }),
        ),
        Effect.mapError(fromSandbox('capture', 'export-workflow-message')),
        Effect.flatMap(
            (
                result,
            ): Effect.Effect<
                | { readonly _tag: 'missing' | 'invalid' }
                | { readonly _tag: 'message'; readonly value: Decoder['Type'] },
                never,
                Decoder['DecodingServices']
            > => {
                if (result._tag !== 'exported') {
                    return Effect.succeed(result)
                }

                return Effect.tryPromise(() => readFile(hostPath, 'utf8')).pipe(
                    Effect.flatMap((text) =>
                        Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text, { onExcessProperty: 'error' }),
                    ),
                    Effect.match({
                        onFailure: () => ({ _tag: 'invalid' as const }),
                        onSuccess: (value) => ({ _tag: 'message' as const, value }),
                    }),
                )
            },
        ),
    )
}
