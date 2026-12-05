#!/bin/sh
set -eu

image_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
msb=${MSB:-msb}
version=$(grep -oE '@openai/codex@[0-9]+\.[0-9]+\.[0-9]+' "$image_dir/Dockerfile")
image=loopfab-agent-codex:${version##*@}
archive=$(mktemp "${TMPDIR:-/tmp}/loopfab-agent-codex.XXXXXXXX.tar")
trap 'rm -f -- "$archive"' EXIT

docker build --tag "$image" "$image_dir" >&2
docker image save --output "$archive" "$image"
"$msb" image load --input "$archive" >&2
digest=$("$msb" image inspect "$image" --format json | jq -er '.digest | select(test("^sha256:[0-9a-f]{64}$"))')
reference="${image%:*}@$digest"
"$msb" image load --input "$archive" --tag "$reference" >&2
printf '%s\n' "$reference"
