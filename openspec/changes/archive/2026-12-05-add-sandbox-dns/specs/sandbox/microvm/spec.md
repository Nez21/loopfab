# Spec Delta

## ADDED Requirements

### Requirement: Guest DNS resolver is configurable

A caller MAY give a VM a list of one to three nameserver IP addresses, which the sandbox SHALL use to resolve allowed names, and MAY turn off DNS rebinding protection so an allowed name can resolve to a private address. Rebinding protection SHALL stay on unless the caller turns it off. DNS settings SHALL NOT widen the network policy: names outside the allowed hosts SHALL still not resolve, and addresses SHALL still be unreachable except through an allowed name.

#### Scenario: Allowed host that only a private resolver knows

- **GIVEN** a VM that allows TCP 443 to `gateway.internal`, which only the resolver `100.100.100.100` knows and which resolves to a private address
- **WHEN** the VM is created with nameserver `100.100.100.100` and rebinding protection off, and makes an HTTPS request to `gateway.internal`
- **THEN** the request gets an HTTP response

#### Scenario: Custom DNS does not open other names

- **GIVEN** a VM with custom DNS settings that allows only `gateway.internal`
- **WHEN** it looks up `other.example`
- **THEN** the lookup fails

#### Scenario: Nameserver that is not an IP address

- **WHEN** a VM is created with nameserver `dns.example` or `1.1.1.1:53`
- **THEN** creation fails with an invalid-spec error before anything boots

#### Scenario: DNS settings without network

- **WHEN** a VM is created with DNS settings and no allowed hosts
- **THEN** creation fails with an invalid-spec error before anything boots
