# Tasks

## 1. Dependency bundles

- [x] 1.1 Accept only GNU file headers and long names in `packages/dependencies/src/bundle.ts`; tests cover a PAX `size` record that hides a file (checked against what `tar` unpacks), a PAX path, a global PAX header, a POSIX header, data after the end marker, a long name with a NUL byte, and a long path that is accepted
- [x] 1.2 Stop the fetch command's processes before packing, and check stored bundles before each use; tests cover the order of the commands, a valid stored bundle, a stored bundle outside the cache folders that is replaced, and a new bundle that is refused

## 2. Commit and export

- [x] 2.1 Commit and export with a new Git folder and a time limit in `packages/sandbox/src/workspace.ts`; tests on real Git cover a filter, an exclude list, a deleted `.git`, a replaced `.git/objects`, a SHA-256 repository, the same commit ID for the same edits, a second commit after a repair turn, and a command that hangs
- [x] 2.2 Run the existing build, spec, verify and archive station tests against the new commit step; they pass without weaker assertions

## 3. Secret

- [x] 3.1 Require `secret.headers` in the sandbox spec and pass it to microsandbox, with `authorization` from the CLI; tests cover an empty list, an invalid header name and the headers of the agent VM
- [x] 3.2 In a real VM, send the placeholder in `Authorization` and in another header to an allowed host that echoes headers, with a made-up secret, and record what arrives; then run the Codex smoke test against the configured gateway

## 4. Test paths

- [x] 4.1 Refuse new test files whose path starts with `-`, and report earlier test files that start with `-` or contain whitespace as `blocked`; tests cover both, a path with brackets that still runs, and a planned scenario that fails at the same time

## 5. Finish

- [x] 5.1 Fetch a real dependency delta in a VM, apply it, and use it again from the cache
- [x] 5.2 Update the `AGENTS.md` files of the changed packages and `CHANGELOG.md`; `pnpm check` exits 0
