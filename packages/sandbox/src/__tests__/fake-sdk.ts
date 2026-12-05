import type { SdkCommand, SdkExecEvent, SdkExecHandle, SdkFsEntry, SdkPort, SdkVm, SdkVmConfig } from '../core.ts'
import type { HostProbe } from '../preflight.ts'

type ScriptStep = SdkExecEvent | { readonly kind: 'wait' } | { readonly kind: 'fail'; readonly message: string }

export interface FakeSdkOptions {
    readonly script?: (command: SdkCommand) => readonly ScriptStep[]
    readonly stop?: 'ok' | 'fail' | 'hang'
    readonly createError?: string
    readonly files?: Readonly<Record<string, { readonly kind: SdkFsEntry['kind']; readonly data?: string }>>
}

const encoder = new TextEncoder()

export const stdoutEvent = (text: string): SdkExecEvent => ({ kind: 'stdout', data: encoder.encode(text) })
export const stderrEvent = (text: string): SdkExecEvent => ({ kind: 'stderr', data: encoder.encode(text) })
export const exit = (code: number): SdkExecEvent => ({ kind: 'exited', code })

export const okProbe: HostProbe = {
    platform: 'linux',
    arch: 'x64',
    kvmUsable: async () => true,
    ensureRuntime: async () => ({ msbPath: '/usr/bin/msb', origin: 'installed' }),
}

export const makeFakeSdk = (options: FakeSdkOptions = {}) => {
    const log: string[] = []
    const configs: SdkVmConfig[] = []
    const stdin: string[] = []
    const decoder = new TextDecoder()

    const handle = (command: SdkCommand): SdkExecHandle => {
        const steps = [...(options.script?.(command) ?? [exit(0)])]
        let isKilled = false
        let wake: (() => void) | undefined

        return {
            recv: async () => {
                for (;;) {
                    if (isKilled) {
                        return
                    }

                    const step = steps.shift()

                    if (step === undefined) {
                        return
                    }

                    if (step.kind === 'fail') {
                        throw new Error(step.message)
                    }

                    if (step.kind !== 'wait') {
                        return step
                    }

                    const { promise, resolve } = Promise.withResolvers<void>()

                    wake = resolve
                    await promise
                }
            },
            write: async (data) => {
                stdin.push(decoder.decode(data))
            },
            closeStdin: async () => {
                stdin.push('<eof>')
            },
            kill: async () => {
                isKilled = true
                log.push(`kill-exec ${command.cmd}`)
                wake?.()
            },
        }
    }

    const sdk: SdkPort = {
        probe: okProbe,
        create: async (config) => {
            log.push(`create ${config.name}`)
            configs.push(config)

            if (options.createError !== undefined) {
                throw new Error(options.createError)
            }

            const vm: SdkVm = {
                stopWithTimeout: async () => {
                    log.push('stop')

                    if (options.stop === 'fail') {
                        throw new Error('stop failed')
                    }

                    if (options.stop === 'hang') {
                        await new Promise(() => {})
                    }
                },
                kill: async () => {
                    log.push('kill-vm')
                },
                execStream: async (command) => {
                    log.push(`exec ${[command.cmd, ...command.args].join(' ')}`)

                    return handle(command)
                },
                listDirectory: async (path) => {
                    log.push(`list ${path}`)

                    return Object.entries(options.files ?? {})
                        .filter(
                            ([filePath]) =>
                                filePath.startsWith(`${path}/`) && !filePath.slice(path.length + 1).includes('/'),
                        )
                        .map(([filePath, file]) => ({ path: filePath, kind: file.kind, size: file.data?.length ?? 0 }))
                },
                openFile: async (path) => {
                    const data = options.files?.[path]?.data

                    if (data === undefined) {
                        throw new Error(`no such file: ${path}`)
                    }

                    const chunks = [encoder.encode(data)]

                    return {
                        recv: async () => chunks.shift(),
                        close: async () => {
                            log.push(`close ${path}`)
                        },
                    }
                },
            }

            return vm
        },
        remove: async (name) => {
            log.push(`remove ${name}`)
        },
    }

    return { sdk, log, configs, stdin }
}
