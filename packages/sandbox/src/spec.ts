import { stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { isAbsolute, posix } from 'node:path'

import { Effect, Redacted, Schema } from 'effect'

import { InvalidSpec } from './errors.ts'

const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,31}$/))
const EnvName = Schema.String.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))
const Hostname = Schema.String.check(
    Schema.isPattern(/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/),
)
const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))
const PositiveInt = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_048_576 }))

export const Mount = Schema.Struct({
    host: Schema.String,
    guest: Schema.String,
    writable: Schema.optionalKey(Schema.Boolean),
})

export const AllowedHost = Schema.Struct({
    host: Hostname,
    port: Port,
})

const Nameserver = Schema.String.check(
    Schema.makeFilter((value) => isIP(value) !== 0 || 'must be an IPv4 or IPv6 address'),
)

const DnsSettings = Schema.Struct({
    nameservers: Schema.Array(Nameserver).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
    rebindProtection: Schema.optionalKey(Schema.Boolean),
})

const HeaderName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]+$/))

const SecretBinding = Schema.Struct({
    env: EnvName,
    value: Schema.Redacted(Schema.String),
    host: Hostname,
    headers: Schema.Array(HeaderName).check(Schema.isMinLength(1)),
})

export const SandboxSpec = Schema.Struct({
    label: Label,
    image: Schema.NonEmptyString,
    allowUnpinned: Schema.optionalKey(Schema.Boolean),
    mounts: Schema.optionalKey(Schema.Array(Mount)),
    env: Schema.optionalKey(Schema.Record(EnvName, Schema.String)),
    allow: Schema.optionalKey(Schema.Array(AllowedHost)),
    secret: Schema.optionalKey(SecretBinding),
    dns: Schema.optionalKey(DnsSettings),
    cpus: Schema.optionalKey(PositiveInt),
    memoryMib: Schema.optionalKey(PositiveInt),
})

export type SandboxSpec = typeof SandboxSpec.Type
export type Mount = typeof Mount.Type
export type AllowedHost = typeof AllowedHost.Type

const PINNED = /@sha256:[0-9a-f]{64}$/

export const BUNDLE_DIRECTORY = '/tmp/loopfab'

const doesOverlapBundleDirectory = (guest: string) =>
    guest === BUNDLE_DIRECTORY || BUNDLE_DIRECTORY.startsWith(`${guest}/`) || guest.startsWith(`${BUNDLE_DIRECTORY}/`)

export interface ResolvedSpec {
    readonly label: string
    readonly image: string
    readonly mounts: readonly Required<Mount>[]
    readonly env: Readonly<Record<string, string>>
    readonly allow: readonly AllowedHost[]
    readonly secret:
        | {
              readonly env: string
              readonly value: Redacted.Redacted<string>
              readonly host: string
              readonly headers: readonly string[]
          }
        | undefined
    readonly dns: { readonly nameservers: readonly string[]; readonly rebindProtection: boolean } | undefined
    readonly cpus: number | undefined
    readonly memoryMib: number | undefined
}

const decode = Schema.decodeUnknownEffect(SandboxSpec)

const invalid = (message: string) => new InvalidSpec({ message })

const checkRules = (spec: SandboxSpec): Effect.Effect<ResolvedSpec, InvalidSpec> => {
    if (!spec.allowUnpinned && !PINNED.test(spec.image)) {
        return Effect.fail(invalid(`image "${spec.image}" is not pinned by digest (@sha256:…)`))
    }

    const mounts = (spec.mounts ?? []).map((mount) => ({ ...mount, writable: mount.writable ?? false }))
    const guests = new Set<string>()

    for (const mount of mounts) {
        if (
            !posix.isAbsolute(mount.guest) ||
            posix.normalize(mount.guest) !== mount.guest ||
            mount.guest.endsWith('/')
        ) {
            return Effect.fail(
                invalid(
                    `mount guest path "${mount.guest}" must be a normalized absolute path without a trailing slash, other than /`,
                ),
            )
        }

        if (doesOverlapBundleDirectory(mount.guest)) {
            return Effect.fail(
                invalid(
                    `mount guest path "${mount.guest}" overlaps ${BUNDLE_DIRECTORY}, which is reserved for the bundle`,
                ),
            )
        }

        if (guests.has(mount.guest)) {
            return Effect.fail(invalid(`guest path "${mount.guest}" is mounted twice`))
        }

        guests.add(mount.guest)

        if (!isAbsolute(mount.host)) {
            return Effect.fail(invalid(`mount host path "${mount.host}" is not absolute`))
        }
    }

    const allow = spec.allow ?? []
    const env = spec.env ?? {}
    const secret = spec.secret

    if (secret !== undefined) {
        if (allow.every((allowed) => allowed.host !== secret.host)) {
            return Effect.fail(invalid(`secret ${secret.env} is bound to ${secret.host}, which is not an allowed host`))
        }

        if (Object.hasOwn(env, secret.env)) {
            return Effect.fail(invalid(`secret ${secret.env} is also set as a plain environment variable`))
        }
    }

    if (spec.dns !== undefined && allow.length === 0) {
        return Effect.fail(invalid('DNS settings need at least one allowed host'))
    }

    return Effect.succeed({
        label: spec.label,
        image: spec.image,
        mounts,
        env,
        allow,
        secret,
        dns:
            spec.dns === undefined
                ? undefined
                : { nameservers: spec.dns.nameservers, rebindProtection: spec.dns.rebindProtection ?? true },
        cpus: spec.cpus,
        memoryMib: spec.memoryMib,
    })
}

export const validateSpec = (input: unknown): Effect.Effect<ResolvedSpec, InvalidSpec> =>
    decode(input, { onExcessProperty: 'error', errors: 'all' }).pipe(
        Effect.mapError((error) => invalid(error.message)),
        Effect.flatMap(checkRules),
    )

const isDirectory = (path: string) =>
    Effect.tryPromise(() => stat(path)).pipe(
        Effect.map((stats) => stats.isDirectory()),
        Effect.orElseSucceed(() => false),
    )

export const resolveSpec = (input: unknown): Effect.Effect<ResolvedSpec, InvalidSpec> =>
    Effect.gen(function* () {
        const spec = yield* validateSpec(input)

        for (const mount of spec.mounts) {
            if (!(yield* isDirectory(mount.host))) {
                return yield* invalid(`mount host path "${mount.host}" is not an existing directory`)
            }
        }

        return spec
    })
