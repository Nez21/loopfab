#!/bin/sh
set -eu

image_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH='' cd -- "$image_dir/../.." && pwd)
msb=${MSB:-msb}
base=${BASE:?set BASE to the loopfab-agent-codex Docker tag, for example loopfab-agent-codex:0.172.0}
pnpm_version=$(jq -er '.packageManager | capture("^pnpm@(?<v>[0-9.]+)$").v' "$root/package.json")
lock=$(git -C "$root" ls-files -z -- pnpm-lock.yaml pnpm-workspace.yaml '*package.json' | (cd "$root" && xargs -0 cat) | sha256sum | cut -c1-12)
image=loopfab-dev:$lock
context=$(mktemp -d "${TMPDIR:-/tmp}/loopfab-dev.XXXXXXXX")
archive=$context.tar
trap 'rm -rf -- "$context" "$archive"' EXIT

cp "$image_dir/Dockerfile" "$context/"
mkdir "$context/workspace"
git -C "$root" ls-files -z -- pnpm-lock.yaml pnpm-workspace.yaml '*package.json' | (cd "$root" && xargs -0 cp --parents -t "$context/workspace")
docker build --build-arg "BASE=$base" --build-arg "PNPM_VERSION=$pnpm_version" --tag "$image" "$context" >&2
docker image save --output "$archive" "$image"
"$msb" image load --input "$archive" >&2
digest=$("$msb" image inspect "$image" --format json | jq -er '.digest | select(test("^sha256:[0-9a-f]{64}$"))')
reference="${image%:*}@$digest"
"$msb" image load --input "$archive" --tag "$reference" >&2
printf '%s\n' "$reference"
