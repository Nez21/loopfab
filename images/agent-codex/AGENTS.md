# Codex base image

Build and load the image into the microsandbox cache from the repository root. Requires Docker and `jq`; the workspace installs `msb` with `@loopfab/sandbox`.

```sh
MSB=packages/sandbox/node_modules/.bin/msb sh images/agent-codex/build.sh
```

The script prints a local `loopfab-agent-codex@sha256:…` reference; it does not publish it. Use the printed reference as `SandboxSpec.image`.

A compatible caller image can extend this image or supply its own Codex CLI. It must support the pinned version's command options and JSONL terminal records, run as a non-root user with a writable home and `/work`, and include Git and the workspace tools (`sh`, `wget`, `getent`, `pgrep`, `find`, `grep`). Spec runs also need the pinned OpenSpec CLI (`openspec`) with telemetry and update checks turned off, its generated proposal skill at `/opt/loopfab/openspec-propose/SKILL.md`, and pinned EGM brainstorm, draft, resolve, review and review-loop skills and resources at `/opt/loopfab/egm`. Select the image by digest. Keep gateway credentials and MCP setup out of the base image; the caller configures gateway egress and secret binding when creating the VM.
