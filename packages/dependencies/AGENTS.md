# @loopfab/dependencies

Gives offline VMs a candidate's dependencies without rebuilding the image. The image holds the base branch's install; a delta adds what a different set of key files needs. It knows no package manager: the repository config names the key files, the cache folders and the fetch command.

- Depends on `@loopfab/sandbox` and `effect` (`type:lib`).
- `dependencyKey` (`key.ts`) hashes the sorted `path NUL blob-id LF` lines of the files at a commit that match `dependencies.key`, read with host git. No match is `NoKeyFiles`.
- `ensureDelta` (`delta.ts`) returns `~/.cache/loopfab/dependencies/<image-digest>/<key>.tar`. When missing, one VM of that image with egress only to `fetch.allow` and no credential clones the commit, runs the fetch command, stops every process it left running and tars the regular files under the cache folders newer than a marker. The host checks the bundle, then renames it into place. A stored bundle is checked again before each use, and one that is refused is fetched again. A failed or timed-out command is `FetchFailed` with bounded output.
- `checkBundle` (`bundle.ts`) reads tar headers on the host and refuses anything but regular files under the cache folders. It accepts only what `tar --format=gnu` writes for them: GNU headers, `L` long names, and zeros after the end marker. PAX headers are refused, because `tar` could then unpack other files than the ones checked.
- `applyDelta` unpacks a bundle into `/` as the image's user. The VM needs `deltaMount(delta)`, which mounts the digest folder read-only at `/loopfab-dependencies`.
- Offline installs must trust the lockfile the fetch VM checked (`pnpm install --offline --frozen-lockfile --trust-lockfile`); keep that flag out of repository settings.
