# Design

## Context

`proposal.md` gives the gaps. The facts that shape the fixes:

- `validateSpec` in `packages/sandbox/src/spec.ts` already checks guest paths across mounts: they must be absolute, normalized, not `/`, and not repeated. The live service and `SandboxFake` both call it before anything boots.
- `exportBundle` in `workspace.ts` writes to `BUNDLE_DIRECTORY` (`/tmp/loopfab`), running `rm -rf /tmp/loopfab && mkdir -p /tmp/loopfab` first.
- The smoke image `alpine/git@sha256:2727…74b7` has `git` (built on libcurl), BusyBox `wget`, `grep` and `find`. It has no `curl` and no `openssl` command.
- microsandbox installs its CA at `/usr/local/share/ca-certificates/microsandbox-ca.crt` and adds it to the system trust store. The guest sees a secret as the placeholder `$MSB_<VAR>`, and the proxy swaps in the real value on TLS requests to the bound host.
- A secret needs an allowed host, so every secret check runs only when the smoke test has network (`LOOPFAB_SANDBOX_SMOKE_NET` is set).

## Goals / Non-Goals

**Goals:**

- Reject a spec that mounts over the bundle folder before the VM boots, in both the live service and the fake.
- Prove the three untested scenarios with checks that fail when the behaviour breaks.

**Non-Goals:**

- Making the bundle folder configurable or unique per call.
- Running a local echo server reachable from the VM. That needs a host-group network rule and its own TLS setup.
- Changing which entries count toward the entry limit, or the `too-many-files` reason name.

## Decisions

**The reserved path is checked in `validateSpec`.** A mount conflicts when its guest path equals `/tmp/loopfab`, is a parent of it (`/tmp`), or is inside it (`/tmp/loopfab/x`). Paths are compared by segment, so `/tmp/loopfab-cache` is fine. The failure is `InvalidSpec` and names the reserved folder. The constant moves to `spec.ts` and `workspace.ts` imports it from there, so one value drives both the check and the export. The public `BUNDLE_DIRECTORY` export stays the same.

- _Alternative: check `vm.mounts` inside `exportBundle`._ That fails only after the agent turn has run and wasted it. It also lets an agent's `rm -rf` reach a mounted host folder in the meantime. Rejected.
- _Alternative: a fresh `mktemp -d` folder per export._ A mount at `/tmp` would still contain it. Rejected.

**Filesystem search: `find / -xdev -type f -exec grep -lF <value> {} +`, expecting no match.** `-xdev` keeps the search on the root filesystem, so it skips `/proc`, `/sys`, `/dev` and the mounts. The command line itself carries the value into `/proc`, which is why that has to be skipped. The test asserts exit code 1 from grep (no match) and empty stdout, with a timeout. It runs right after the existing `printenv` check.

**Substitution check uses an optional echo endpoint: `LOOPFAB_SANDBOX_SMOKE_ECHO_URL`.** This is an HTTPS URL that echoes request headers in the response body, such as `https://postman-echo.com/headers`. When it is set, its host is added to the allow list and the secret is bound to it. Otherwise the secret stays bound to the `LOOPFAB_SANDBOX_SMOKE_NET` host. The VM runs `wget -q -O - --header "Authorization: Bearer $SMOKE_TOKEN" <url>`, so the guest shell expands the placeholder. The test then asserts the response holds the real value. The echo hands the value back to the guest on purpose, so this check runs last, after the filesystem search, and writes only to stdout. The value is a fixed fake (`loopfab-smoke-not-a-real-secret`), so sending it to a public echo service exposes nothing.

- _Alternative: a hard-coded echo service._ That would tie the default smoke run to one third party. Keeping it opt-in matches how `LOOPFAB_SANDBOX_SMOKE_NET` already works.

**Issuer check: git with the sandbox CA as its only trust anchor.** The VM runs `git -c http.sslCAInfo=<sandbox CA> -c http.sslCAPath=<empty folder> ls-remote https://<allowed host>/` with `GIT_TRACE_CURL=1`. If the handshake succeeds while trusting nothing but the sandbox CA, the certificate chains to that CA. The test asserts the trace contains a received `HTTP/` status line and no TLS verification failure. libcurl words that failure as either `SSL certificate problem` or, with the image's OpenSSL build, `SSL certificate OpenSSL verify result`, so the test matches both. Trusting the host's full public CA bundle instead fails with `self-signed certificate in certificate chain`, which confirms the proxy re-signs rather than passing the origin certificate through. The git exit code is ignored, because the host need not serve a repo. `sslCAPath` points at an empty folder because otherwise libcurl may still read `/etc/ssl/certs`, which holds the public CAs, and a certificate passed straight through would then wrongly pass the check.

- _Alternative: read the issuer from the trace._ The issuer line depends on libcurl's TLS backend and how much it logs. Trusting only one anchor is the stronger check and doesn't depend on log format.

**Mode-change unit test runs real git on the host.** It runs through the existing host-mapped `Vm` in `workspace.test.ts`: make a tracked file executable, commit, and assert `git ls-tree` shows `100755` for it in the new commit. The host helper doesn't override `core.fileMode`, so git sees the change.

## Risks / Trade-offs

- [microsandbox may swap the placeholder only in some parts of a request, such as the body but not headers] → The echo check will show this. If headers aren't substituted, the apply step records the finding in this design, changes the check to the part that is substituted, and states it in the `sandbox/microvm` spec.
- [Echo services change their response shape] → The assertion only checks that the value appears somewhere in the body.
- [`find / -xdev` on a large image is slow] → The smoke image is small. The command gets a timeout, so a slow search fails rather than hangs.
- [**BREAKING**: specs that mount `/tmp` now fail] → No caller exists yet. The error names the reserved folder.

## Migration Plan

Nothing to migrate. `packages/sandbox/AGENTS.md` documents the reserved folder and the new optional smoke variable.
