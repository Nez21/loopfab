# loopfab development image

An agent image for running loopfab on its own repository. It extends a `loopfab-agent-codex` image with pnpm and a pnpm store prefilled from this workspace's lockfile, so the agent and the offline check VM can run `pnpm install --offline --frozen-lockfile` and `pnpm check` without network access.

Build and load it from the repository root after building the agent image. Requires Docker and `jq`.

```sh
BASE=loopfab-agent-codex:0.172.0 MSB=$PWD/packages/sandbox/node_modules/.bin/msb sh images/loopfab-dev/build.sh
```

The tag is `loopfab-dev:<hash>`, where the hash covers `pnpm-lock.yaml`, `pnpm-workspace.yaml` and every `package.json`. Rebuild it whenever one of them changes and put the printed `loopfab-dev@sha256:…` reference in `.loopfab/config.yaml`.

The check installs and runs the whole workspace, so give the agent and check VMs at least 4 CPUs and 8 GiB of memory; the default size runs out of memory.
