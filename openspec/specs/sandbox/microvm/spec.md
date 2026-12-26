# sandbox/microvm Specification

## Purpose

Runs untrusted code (agent turns, repo checks, tests) inside a hardware-isolated microVM that the engine fully controls: what it can see on the host, what it can reach on the network, which secret it can use, and when it is destroyed.

## Requirements

### Requirement: Host preflight

Before any VM is created, the sandbox SHALL report whether the host can run microVMs, and SHALL fail with a distinct "host unsupported" error naming the missing prerequisite instead of attempting to boot.

#### Scenario: Linux host without KVM

- **GIVEN** a Linux host where `/dev/kvm` is missing or not readable and writable by the current user
- **WHEN** the preflight runs
- **THEN** it fails with the "host unsupported" error naming `/dev/kvm`
- **AND** no VM, runtime download or network request is attempted

#### Scenario: Unsupported platform

- **GIVEN** a host that is neither Linux nor macOS on Apple Silicon
- **WHEN** the preflight runs
- **THEN** it fails with the "host unsupported" error naming the platform

#### Scenario: Supported host

- **GIVEN** a Linux host with a usable `/dev/kvm`
- **WHEN** the preflight runs
- **THEN** it succeeds and the microVM runtime is ready for later creates

### Requirement: VM lifetime is bounded by its scope

A VM SHALL exist only within the scope that created it. When the scope closes, whether by success, failure or interruption, the VM SHALL be stopped and removed, including its stored configuration. If a graceful stop fails or exceeds its timeout, the VM SHALL be force-killed and then removed.

#### Scenario: Scope ends normally

- **WHEN** a scope that created a VM completes successfully
- **THEN** the VM is stopped and removed, and it no longer appears in the runtime's sandbox list

#### Scenario: Scope fails or is interrupted

- **WHEN** a scope that created a VM fails or is interrupted while a command is running
- **THEN** the running command is killed, and the VM is stopped and removed before the failure propagates

#### Scenario: Stop hangs

- **GIVEN** a VM that does not finish a graceful stop within the stop timeout
- **WHEN** its scope closes
- **THEN** the VM is force-killed and removed

### Requirement: Unique VM names

Every VM SHALL get a name that is unique on the host, so concurrent runs never collide and a leftover VM can be traced to the run that created it.

#### Scenario: Two creates with the same label

- **WHEN** two VMs are created at the same time with the same caller-supplied label
- **THEN** both are created with distinct names that start with that label

### Requirement: Image by reference

A VM SHALL boot from the OCI image reference the caller gives. A reference that is not pinned by digest SHALL be rejected unless the caller explicitly allows unpinned images.

#### Scenario: Digest-pinned image

- **WHEN** a VM is created from an image reference that ends in `@sha256:<digest>`
- **THEN** the VM boots from that image

#### Scenario: Tag-only image

- **WHEN** a VM is created from `node:24` without allowing unpinned images
- **THEN** creation fails with an invalid-spec error before anything boots

### Requirement: Explicit mounts only

A VM SHALL see only the host paths the caller mounts. Each mount SHALL be read-only unless the caller marks it writable, and the host path SHALL be an existing absolute directory. No mount's guest path SHALL equal, contain or sit inside `/tmp/loopfab`, the guest folder reserved for the workspace bundle, so the bundle is always written inside the VM and never onto the host.

#### Scenario: Read-only mount refuses writes

- **GIVEN** a host directory mounted read-only at `/source`
- **WHEN** a command in the VM tries to create, change or delete a file under `/source`
- **THEN** the command fails and the host directory is unchanged

#### Scenario: Writable mount reaches the host

- **GIVEN** an empty host directory mounted writable at `/out`
- **WHEN** a command in the VM writes `/out/result.txt`
- **THEN** the file exists in the host directory after the command exits

#### Scenario: Relative or missing host path

- **WHEN** a mount names a relative host path or a path that does not exist
- **THEN** creation fails with an invalid-spec error before anything boots

#### Scenario: Mount over the reserved bundle folder

- **WHEN** a mount's guest path is `/tmp`, `/tmp/`, `/tmp/loopfab` or `/tmp/loopfab/x`
- **THEN** creation fails with an invalid-spec error naming the reserved folder, before anything boots

#### Scenario: Mount next to the reserved bundle folder

- **WHEN** a mount's guest path is `/tmp/loopfab-cache` or `/tmp/other`
- **THEN** the mount is accepted

### Requirement: Network is denied by default

A VM's network SHALL deny all egress unless the caller allows specific hosts and ports, and names outside the allowed hosts SHALL NOT resolve. Denial SHALL be judged by whether a request gets through: a TCP connect inside the VM can succeed even to a denied host, because the proxy accepts first and filters after.

#### Scenario: No allowed hosts

- **WHEN** a VM created with no allowed hosts makes an HTTPS request or a name lookup
- **THEN** both fail

#### Scenario: One allowed host

- **GIVEN** a VM that allows TCP 443 to `gateway.example`
- **WHEN** it makes an HTTPS request to `gateway.example` and to `other.example`, and looks up `other.example`
- **THEN** the first request succeeds, the second request fails, and the lookup fails

### Requirement: TLS to allowed hosts is intercepted

The sandbox SHALL intercept TLS on every allowed port with its own CA and install that CA in the guest's trust store, because the proxy can only match an HTTPS connection to an allowed domain once it reads the name.

#### Scenario: Agent sees a sandbox-issued certificate

- **GIVEN** a VM that allows TCP 443 to `gateway.example`
- **WHEN** a client in the VM that uses the system CA bundle connects to `https://gateway.example`
- **THEN** the handshake succeeds and the certificate it sees is issued by the sandbox CA

### Requirement: Secret bound to one host

A VM SHALL accept at most one secret, exposed as an environment variable whose value inside the VM is a placeholder. The real value SHALL be substituted only in TLS requests to the one host the secret is bound to, and that host SHALL also be an allowed network host.

#### Scenario: VM never sees the real value

- **GIVEN** a VM with secret `GATEWAY_KEY` bound to `gateway.example`
- **WHEN** a command prints the environment or searches the VM's filesystem for the real value
- **THEN** the real value does not appear

#### Scenario: Secret host not allowed by the network policy

- **WHEN** a VM is created with a secret bound to a host the network policy does not allow
- **THEN** creation fails with an invalid-spec error before anything boots

#### Scenario: Secret value never logged

- **WHEN** creation fails for any reason while a secret is set
- **THEN** the error and any log line contain the secret's name but not its value

### Requirement: Buffered command execution

The sandbox SHALL run a command with arguments, optional working directory, environment and timeout, and return its exit code with stdout and stderr each capped at a caller-set byte limit. A non-zero exit code SHALL be a normal result, not an error.

#### Scenario: Non-zero exit

- **WHEN** a command exits with code 3
- **THEN** the result has exit code 3 and the captured output, and no error is raised

#### Scenario: Output over the cap

- **GIVEN** an output cap of 1 MiB
- **WHEN** a command writes 5 MiB to stdout
- **THEN** the result holds the first 1 MiB of stdout and is marked truncated

#### Scenario: Timeout

- **WHEN** a command runs past its timeout
- **THEN** the process is killed and the result is a timeout error that carries the output captured so far

### Requirement: Streamed command execution

The sandbox SHALL run a command as a stream of stdout chunks, stderr chunks and one final exit event. Chunks SHALL keep their order within each of stdout and stderr; the order between the two streams is not guaranteed, because they reach the host over separate pipes. Interrupting the stream consumer SHALL kill the process in the VM.

#### Scenario: Ordered events

- **WHEN** a command prints `a` then `c` to stdout, `b` to stderr, then exits 0
- **THEN** the stream yields stdout `a` before stdout `c`, a stderr `b` event, and an exit event with code 0 as the last event, then ends

#### Scenario: Consumer stops early

- **WHEN** the consumer of a streamed long-running command is interrupted
- **THEN** the process in the VM is killed and the VM remains usable for further commands

#### Scenario: Stream input

- **GIVEN** a command started with stdin enabled
- **WHEN** the caller writes bytes and then closes stdin
- **THEN** the process receives those bytes followed by end of file

### Requirement: Typed failures

Every sandbox operation SHALL fail only with typed errors that distinguish host unsupported, invalid spec, create failure, command timeout and runtime failure, and each error SHALL carry the VM name when one exists.

#### Scenario: Runtime error during exec

- **WHEN** the microVM runtime reports an error while running a command
- **THEN** the operation fails with the runtime-failure error carrying the VM name and the runtime's message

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

### Requirement: Limit the secret to named headers

A secret SHALL name at least one request header. The real value SHALL be substituted only in those headers, never in another header, the URL or the body. For agents, the header SHALL be `Authorization`.

#### Scenario: Placeholder in another header

- **GIVEN** a VM with a secret limited to `Authorization`
- **WHEN** a command sends the placeholder to the bound host in the header `X-Note`
- **THEN** the host does not receive the real value

#### Scenario: Agent request

- **WHEN** the agent calls its gateway with the placeholder in `Authorization`
- **THEN** the gateway receives the real value

#### Scenario: No header named

- **WHEN** a VM is created with a secret that names no header
- **THEN** creation fails with an invalid-spec error before anything boots
