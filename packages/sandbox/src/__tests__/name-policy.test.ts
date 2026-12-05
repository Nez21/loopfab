import { describe, expect, it } from 'vitest'

import { vmName } from '../name.ts'
import { egressPolicy, interceptedPorts } from '../policy.ts'

describe('unique names', () => {
    it('Two creates with the same label get distinct names that start with the label', () => {
        const first = vmName('build')
        const second = vmName('build')

        expect(first).toMatch(/^build-[a-z2-7]{8}$/)
        expect(second).toMatch(/^build-[a-z2-7]{8}$/)
        expect(first).not.toBe(second)
    })
})

describe('network denied by default', () => {
    it('No allowed hosts: deny everything, including DNS', () => {
        expect(egressPolicy([])).toEqual({ defaultEgress: 'deny', defaultIngress: 'deny', rules: [] })
    })

    it('One allowed host: TCP to that host and port only, with TLS intercepted on that port', () => {
        const policy = egressPolicy([{ host: 'gateway.example', port: 443 }])

        expect(policy.defaultEgress).toBe('deny')
        expect(
            interceptedPorts([
                { host: 'gateway.example', port: 443 },
                { host: 'other.example', port: 443 },
            ]),
        ).toEqual([443])
        expect(policy.rules).toEqual([
            {
                direction: 'egress',
                destination: { kind: 'domain', domain: 'gateway.example' },
                protocols: ['tcp'],
                ports: [{ start: 443, end: 443 }],
                action: 'allow',
            },
        ])
    })
})
