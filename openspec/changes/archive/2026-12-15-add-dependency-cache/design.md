## Context

The build station clones the candidate into `/work` in a fresh VM and runs the trusted check command offline (`stations/build`, "Check the publishable tree in a fresh VM"). This repo's image pre-fetches the base branch's pnpm store, so a candidate whose lockfile adds a package fails its check. Spike results with Node 26, pnpm 12.28.0 and msb 0.7.16, 2026-12-15:

- The first offline install from a store-only image takes 92–99 s, whether pnpm verifies store integrity, copies or hardlinks. With the base install in the image's `/work`, an install of the base or the candidate (with its delta) takes 0.3 s.
- A delta for two new packages is 22 store files plus pnpm's SQLite `v11/index.db`, about 7 MB, and applies in under 60 ms.
- pnpm 12 checks every lockfile package against `minimumReleaseAge` when the lockfile changes. Publish times come from the registry and aren't cached, so the fetch takes about 287 s, and an offline install of a changed lockfile fails with `ERR_PNPM_NO_OFFLINE_META`. pnpm's maintainers recommend `--trust-lockfile` for the offline step after an online check of the same lockfile (pnpm/pnpm#18063).
- msb matches domain egress rules only with TLS interception on. The sandbox already intercepts every allowed port.

## Goals / Non-Goals

**Goals:**

- Fast agent, check and acceptance VMs, using an image built from the base branch.
- Candidates may add or change dependencies without an image rebuild.
- Check and acceptance VMs stay offline, and the supply-chain check still runs once for each lockfile.
- No package-manager or language logic in loopfab: the repository config names the commands, folders, key files and protected files.
- A person sees every dependency change before it goes further, unless the repository opts out.

**Non-Goals:**

- Reading lockfiles to list which packages were added. The approval shows the diff of the key files.
- Rebuilding the image automatically when the base's key files change. A stale image is only slower.
- Pruning the host cache.

## Decisions

- **Key.** The key is the SHA-256 of the sorted `path NUL blob-id LF` lines for the files at a commit that match `dependencies.key`. It is read from git on the host, never from a VM. A tree with no matching files is refused.
- **Fetch VM.** It boots from the image of the VM that will apply the delta (the agent, check or acceptance image), with `fetch.cpus`, `fetch.memoryMib` and `fetch.allow`, without the agent credential. It clones the candidate, touches a marker, runs `fetch.command` in `/work` with `fetch.timeoutSeconds` (default 900), and then exports a tar of the regular files under the `cache` folders that are newer than the marker, as paths relative to `/`. The export reuses `sandbox/output`, which caps it at 1 GiB. The host writes the bundle to a temporary name and then renames it, so it is never half-written.
- **One fetch per image and key.** A delta holds only what its image lacked, so the host stores it as `~/.cache/loopfab/dependencies/<image-digest>/<key>.tar` and reuses it across runs. A fetch for the key the image was built from adds almost nothing, and an image built from an older base still works: its deltas are just larger.
- **Apply.** Before its command, a VM extracts the bundle over `/` as the agent user. A bundle that names files outside the `cache` folders is refused on the host before any VM uses it.
- **Trust.** Supply-chain checks run only in the fetch VM, which the host controls and which handles one exact key. Offline VMs trust that result: this repo passes `--trust-lockfile` in its check command, and `trustLockfile` stays out of `pnpm-workspace.yaml`, so installs on the user's machine still verify.
- **Fetch failure.** A nonzero exit or timeout fails the check with the fetch output as diagnostics, and the station's normal repair turn follows. A blocked registry request appears in that output.
- **Agent network.** With `agentNetwork: true`, agent VMs allow `fetch.allow` in addition to the model host. Check and acceptance VMs never get it.
- **Protected paths.** `build.protected` is a list of globs matched against repo paths, read from the base commit's config. `.loopfab/**` and the fixed folder are always protected. When a path matches both `build.protected` and `dependencies.key`, it is protected. This repository lists `nx.json`, `**/project.json`, `**/tsconfig*.json`, `**/*.config.*`, `.oxlintrc.json`, `.npmrc` and `pnpm-workspace.yaml`. Adding `**/project.json` closes a gap in the old list, which let a candidate change the Nx targets that `pnpm check` runs.
- **Dependency changes.** A candidate changes dependencies when a path matching `dependencies.key` differs from the base. Key files can hold more than dependencies (`package.json` holds the scripts the check runs), so the default is `approve`: a person reads the diff. With `deny` the station ends `gate-changed` before the check, as today. With `approve` or `allow` the check runs and the build publishes, and the outcome lists the changed key files. Publishing is safe before approval, because it only creates the local `loopfab/build/<id>` branch.
- **Dependency approval.** In a workflow with `approve`, after a build step publishes with changed key files, the workflow waits like an approval gate before following the build's route: exit 6 without a terminal, the branch, commit and changed files shown, and `yes` through `--answers`. Any other reply becomes the workflow feedback and runs a revision of the same build, which is gated again if it still changes key files. The wait is recorded as a gate step and doesn't count against `maxSteps`, but each revision does. A standalone `loopfab build` reports the changed files and doesn't wait.
- **Prompts.** The build and repair prompts list `build.protected` and, with `deny`, `dependencies.key`, instead of the fixed sentence forbidding manifests and lockfiles.
- **Prepared workspace.** If `/work` exists and is not empty, the clone runs `git init`, fetches the commit from `/source`, and checks it out with `--force`. Tracked files are overwritten from the commit, so files baked into the image can't change the candidate. It keeps ignored files and leaves no remote.
- **Image.** `images/loopfab-dev` installs the base workspace into `/work` in the same layer that fetches the store, so the files are hardlinked once instead of being copied into a second layer.

## Risks / Trade-offs

- [The first fetch for a new lockfile takes minutes while pnpm checks publish times] → Once per key, cached on the host. Accepted.
- [A compromised fetch command could put files into the cache folders] → It runs the base commit's command in a VM without credentials that reaches only `fetch.allow`, and bundle paths are limited to the `cache` folders.
- [`--trust-lockfile` skips checks that an offline VM can't do anyway] → The fetch VM already checked the same lockfile. The trust is per key and was approved on 2026-12-15.
- [Moving the protected list into config leaves repositories without `build.protected` with less protection] → Called out as breaking in the CHANGELOG, and the example config lists the old files. Approved on 2026-12-15.
- [`allow` lets a candidate change scripts in a manifest without anyone looking] → Opt-in; `approve` is the default.
- [A large lockfile change makes a large delta] → Capped at 1 GiB. Rebuilding the image shrinks it.
