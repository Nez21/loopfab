import { Effect } from 'effect'

import { HostUnsupported } from '#/errors.ts'

export interface RuntimeInfo {
    readonly msbPath: string
    readonly origin: string
}

export interface HostInfo {
    readonly platform: string
    readonly arch: string
    readonly runtime: RuntimeInfo
}

export interface HostProbe {
    readonly platform: string
    readonly arch: string
    readonly kvmUsable: () => Promise<boolean>
    readonly ensureRuntime: () => Promise<RuntimeInfo>
}

const SUPPORTED: Readonly<Record<string, readonly string[]>> = {
    linux: ['x64', 'arm64'],
    darwin: ['arm64'],
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const preflight = (probe: HostProbe): Effect.Effect<HostInfo, HostUnsupported> =>
    Effect.gen(function* () {
        const { platform, arch } = probe

        if (!SUPPORTED[platform]?.includes(arch)) {
            return yield* new HostUnsupported({
                reason: `platform ${platform}/${arch} is not supported (need linux x64/arm64 or darwin arm64)`,
            })
        }

        if (platform === 'linux' && !(yield* Effect.promise(probe.kvmUsable))) {
            return yield* new HostUnsupported({
                reason: '/dev/kvm is missing or not readable and writable by this user',
            })
        }

        const runtime = yield* Effect.tryPromise({
            try: probe.ensureRuntime,
            catch: (error) => new HostUnsupported({ reason: `microsandbox runtime is not ready: ${message(error)}` }),
        })

        return { platform, arch, runtime }
    })
