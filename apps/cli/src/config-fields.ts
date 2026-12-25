import { Schema } from 'effect'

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
