import { constants } from 'node:fs'
import { access } from 'node:fs/promises'

import { Layer } from 'effect'
import { ensureRuntime, Sandbox as MicroSandbox } from 'microsandbox'
import type { NetworkPolicy } from 'microsandbox'

import { makeSandbox } from './core.ts'
import type { CoreOptions, SdkExecHandle, SdkPort, SdkVm } from './core.ts'
import { egressPolicy, interceptedPorts } from './policy.ts'
import { Sandbox } from './sandbox.ts'

interface NetworkSetup {
    policy(policy: NetworkPolicy): NetworkSetup
    tls(configure: (tlsBuilder: { interceptedPorts(ports: number[]): unknown }) => unknown): NetworkSetup
    dns(configure: (dnsBuilder: DnsSetup) => DnsSetup): NetworkSetup
}

interface DnsSetup {
    nameservers(servers: string[]): DnsSetup
    rebindProtection(isEnabled: boolean): DnsSetup
}

const toNetworkPolicy = (policy: ReturnType<typeof egressPolicy>): NetworkPolicy => policy

const kvmUsable = async () => {
    try {
        await access('/dev/kvm', constants.R_OK | constants.W_OK)

        return true
    } catch {
        return false
    }
}

const sdkPort: SdkPort = {
    probe: {
        platform: process.platform,
        arch: process.arch,
        kvmUsable,
        ensureRuntime: async () => {
            const runtime = await ensureRuntime()

            return { msbPath: runtime.msbPath, origin: runtime.origin }
        },
    },

    create: async (config) => {
        let builder = MicroSandbox.builder(config.name)
            .image(config.image)
            .envs({ ...config.env })

        for (const mount of config.mounts) {
            builder = builder.volume(mount.guest, (volumeBuilder) =>
                mount.readonly ? volumeBuilder.bind(mount.host).readonly() : volumeBuilder.bind(mount.host),
            )
        }

        if (config.cpus !== undefined) {
            builder = builder.cpus(config.cpus)
        }

        if (config.memoryMib !== undefined) {
            builder = builder.memory(config.memoryMib)
        }

        if (config.allow.length === 0) {
            builder = builder.disableNetwork()
        } else {
            const policy = toNetworkPolicy(egressPolicy(config.allow))
            const ports = interceptedPorts(config.allow)
            const { dns } = config
            builder = builder.network((network: NetworkSetup) => {
                const configured = network.policy(policy).tls((tlsBuilder) => tlsBuilder.interceptedPorts(ports))

                return dns === undefined
                    ? configured
                    : configured.dns((dnsBuilder) =>
                          dnsBuilder.nameservers([...dns.nameservers]).rebindProtection(dns.rebindProtection),
                      )
            })
        }

        if (config.secret !== undefined) {
            const { env, value, host, headers } = config.secret
            builder = builder.secret((secretBuilder) =>
                secretBuilder
                    .env(env)
                    .value(value)
                    .allow(host)
                    .substituteInHeaderFields([...headers]),
            )
        }

        const vm = await builder.create()

        const sdkVm: SdkVm = {
            stopWithTimeout: (timeoutMs) => vm.stopWithTimeout(timeoutMs),
            kill: () => vm.kill(),
            execStream: async (command) => {
                const handle = await vm.execStreamWith(command.cmd, (execBuilder) => {
                    let execOptions = execBuilder.args([...command.args]).envs({ ...command.env })

                    if (command.cwd !== undefined) {
                        execOptions = execOptions.cwd(command.cwd)
                    }

                    return command.hasStdin ? execOptions.stdinPipe() : execOptions.stdinNull()
                })
                const sink = command.hasStdin ? await handle.takeStdin() : undefined

                const wrapped: SdkExecHandle = {
                    recv: async () => (await handle.recv()) ?? undefined,
                    write: async (data) => {
                        if (sink === undefined || sink === null) {
                            throw new Error('stdin is not piped for this command')
                        }

                        await sink.write(data)
                    },
                    closeStdin: async () => {
                        await sink?.close()
                    },
                    kill: () => handle.kill(),
                }

                return wrapped
            },
            listDirectory: (path) => vm.fs().list(path),
            openFile: async (path) => {
                const stream = await vm.fs().readStream(path)

                return {
                    recv: async () => (await stream.recv()) ?? undefined,
                    close: () => stream[Symbol.asyncDispose](),
                }
            },
        }

        return sdkVm
    },

    remove: (name) => MicroSandbox.remove(name),
}

export const makeSandboxLive = (options?: Partial<CoreOptions>) => Layer.succeed(Sandbox, makeSandbox(sdkPort, options))

export const SandboxLive = makeSandboxLive()
