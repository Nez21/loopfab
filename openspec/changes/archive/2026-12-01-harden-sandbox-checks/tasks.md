# Tasks

## 1. Reserved bundle folder

- [x] 1.1 Move `BUNDLE_DIRECTORY` into `src/spec.ts`, import it in `src/workspace.ts`, and keep the public export from `src/index.ts` unchanged. Verify with `pnpm nx typecheck @loopfab/sandbox` and the existing workspace tests.
- [x] 1.2 In `validateSpec`, reject a mount whose guest path equals, contains or sits inside `BUNDLE_DIRECTORY`, comparing by path segment, with an `InvalidSpec` that names the folder. Verify in `spec.test.ts` with the scenarios "Mount over the reserved bundle folder" (`/tmp`, `/tmp/loopfab`, `/tmp/loopfab/x`) and "Mount next to the reserved bundle folder" (`/tmp/loopfab-cache`, `/tmp/other`), and in `testing.test.ts` that `SandboxFake` rejects a `/tmp` mount too.
- [x] 1.3 Document the reserved folder under the rules in `packages/sandbox/AGENTS.md`. Verify that `pnpm fmt:check` passes.
- [x] 1.4 Reject guest paths with a trailing slash in `validateSpec`, so `/tmp/` can't bypass the reserved-folder check and `/x` and `/x/` can't slip past the mounted-twice check. Verify in `spec.test.ts` with `/tmp/`, `/tmp/loopfab/` and `/x/`.

## 2. Commit mode changes

- [x] 2.1 Add a `workspace.test.ts` case that makes a tracked file executable, commits, and asserts `git ls-tree <commit> <file>` shows mode `100755`. Verify that it passes with `pnpm exec vitest run workspace` and fails if `commitWorkspace` stops staging mode changes (check by hand once with `git add --all` swapped for `git add --all --chmod=-x`, then revert).

## 3. Smoke checks for secrets and TLS

- [x] 3.1 In `smoke.test.ts`, after the `printenv` check, search the root filesystem with `find / -xdev -type f -exec grep -lF <value> {} +` under a timeout, and assert exit code 1 with empty stdout. Verify that it passes with `LOOPFAB_SANDBOX_SMOKE_NET=github.com`.
- [x] 3.2 Add the issuer check. Run `git ls-remote` against the allowed host with `GIT_TRACE_CURL=1`, `http.sslCAInfo` set to the sandbox CA and `http.sslCAPath` set to an empty folder. Assert the trace shows a received `HTTP/` status line and no TLS verification failure (`SSL certificate problem` or `SSL certificate OpenSSL verify result`). Verify that it passes with networking on, and that it fails when `http.sslCAInfo` points at a CA bundle without the sandbox CA (check by hand once, then revert).
- [x] 3.3 Add optional `LOOPFAB_SANDBOX_SMOKE_ECHO_URL`. When set, add its host to the allow list, bind the secret to it, and run the `wget --header "Authorization: Bearer $SMOKE_TOKEN"` echo as the last check, asserting the body holds the real value. Verify by running with `LOOPFAB_SANDBOX_SMOKE_NET=github.com LOOPFAB_SANDBOX_SMOKE_ECHO_URL=https://postman-echo.com/headers`. If headers aren't substituted, record that under Risks in `design.md` and add it to the `sandbox/microvm` delta before changing the check.
- [x] 3.4 Update the smoke section of `packages/sandbox/AGENTS.md` with the echo variable and the checks it turns on. Verify that the documented command runs as written.

## 4. Spec wording and integration

- [x] 4.1 Confirm the `sandbox/output` delta's "Too many files" scenario (now worded as entries) matches the `too-many-files` case in `output.test.ts` (`mkdir a b c` with `maxEntries: 2`). Rename that test so its title says entries. Verify with `pnpm exec vitest run output`.
- [x] 4.2 Run `pnpm check`, both smoke modes (offline, and networked with the echo URL), and `openspec validate harden-sandbox-checks --strict`. Verify all exit 0.

## Workflow follow-up

- Run the OpenSpec verify steps for this change before archiving it.
- Archive the change with `openspec archive harden-sandbox-checks --yes`.
