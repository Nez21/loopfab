# Design

## Context

- The PAX bundle, the Git filter and the test file name were reproduced on the current code. The other points come from reading the code: processes left by a fetch, unchecked cached bundles, missing time limits, unsafe earlier test paths, and the header substitution, which the microsandbox type definitions also warn about.
- The agent and loopfab's own commands run as the same user in the VM. `stopGuestProcesses` ends the agent's processes, but the files they wrote stay.
- The host already checks what leaves a VM: the bundle must hold one commit on the base, and a new VM checks its tree. A filter could therefore not reach the host, but it could run code after the agent was stopped, or hang the run.

## Goals / Non-Goals

**Goals:**

- The files the host checks are the files a VM unpacks.
- Nothing the agent wrote into `/work/.git` influences the commit.

**Non-Goals:**

- Judging the content of dependency files. A fetch command can still put a harmful package into the cache folders; the lockfile and the allowed hosts are the guard there.
- Protecting the runner's configuration from a build. That is what `build.protected` is for.
- Hiding the key from the gateway itself, or stopping an agent from using it through the gateway.

## Decisions

- **Refuse PAX instead of reading it.** The fetch VM packs with `tar --format=gnu`, which writes only file headers and `L` long names. A complete PAX reader would have to agree with GNU tar on every key. A long name ends at its first NUL byte, as `tar` reads it.
- **Fetch a refused cached bundle again.** The key does not contain the cache folders, so a config change alone can make a stored bundle invalid. Refusing would leave the user to delete a file they do not know. A new bundle that is refused still ends the run.
- **A new Git folder instead of more `-c` flags.** Filters have free names, so no list of flags can switch them all off. The new folder lies in the reserved bundle folder, uses the object format of `/source`, and borrows its objects through `alternates`, so nothing is copied. A trial with Git 2.56.1 gave the same tree as today for changed, new, executable, linked and nested files, without running the filter. The only difference was the file hidden by the exclude list. `cloneWorkspace` creates `/work` in the same object format: without that, a SHA-256 repository already failed at the clone, so the commit step could not be tested there.
- **The caller names the headers.** The sandbox does not know which header an API uses, so `secret.headers` is required there. The CLI passes `authorization`, which Codex uses for its key.
- **Report unsafe earlier paths as `blocked`.** Leaving those files out would hide regressions. Quoting them is not possible, because the test command splits `LOOPFAB_TEST_FILES` at spaces. Paths with brackets stay allowed, because existing projects use them.

## Risks / Trade-offs

- A gateway that reads its key from another header stops working → none is known, since Codex sends `Authorization`. The real run in the tasks checks the configured gateway.
- microsandbox may block a request with the placeholder in another header instead of passing it on → both are safe; the task records which one happens.
- Repositories with whitespace in earlier acceptance test paths end `blocked` → the runner gets broken paths for them today. The changelog says so.
- Each commit reads every tracked file, because the new index has no file times → this is already so today, since each commit uses a new index.
