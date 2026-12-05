FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git procps ripgrep wget \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global @openai/codex@0.172.0 \
    && npm cache clean --force

RUN useradd --create-home --uid 1001 agent \
    && install -d -o agent -g agent /work /home/agent/.codex

ENV HOME=/home/agent CODEX_HOME=/home/agent/.codex
USER agent
WORKDIR /work
