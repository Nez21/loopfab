FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git procps ripgrep wget \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global @openai/codex@0.172.0 @fission-ai/openspec@2.2.0 \
    && npm cache clean --force

ENV OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1 OPENSPEC_NO_UPDATE_CHECK=1

RUN set -eu; \
    setup=$(mktemp -d); \
    openspec init --tools codex --scope project --profile core --no-animation "$setup"; \
    install -m 0644 -D "$setup/.agents/skills/openspec-propose/SKILL.md" /opt/loopfab/openspec-propose/SKILL.md; \
    rm -rf "$setup"

RUN set -eu; \
    revision=d35a61db814c81aa8714aee0087464867e1b9981; \
    archive=$(mktemp); \
    wget -qO "$archive" "https://codeload.github.com/google/elephant-goldfish-model/tar.gz/$revision"; \
    printf '%s  %s\n' 3530975366dbec3c69db6a522d231418ecd7bd751598a2b985d5a28718767716 "$archive" | sha256sum -c -; \
    mkdir -p /opt/loopfab/egm; \
    tar -xzf "$archive" --strip-components=1 --no-same-owner -C /opt/loopfab/egm \
        "elephant-goldfish-model-$revision/LICENSE" \
        "elephant-goldfish-model-$revision/skills/egm-brainstorm" \
        "elephant-goldfish-model-$revision/skills/egm-draft" \
        "elephant-goldfish-model-$revision/skills/egm-resolve" \
        "elephant-goldfish-model-$revision/skills/egm-review" \
        "elephant-goldfish-model-$revision/skills/egm-review-loop" \
        "elephant-goldfish-model-$revision/agents" \
        "elephant-goldfish-model-$revision/resources" \
        "elephant-goldfish-model-$revision/docs/codex.md" \
        "elephant-goldfish-model-$revision/docs/harnesses.md"; \
    rm "$archive"

RUN useradd --create-home --uid 1001 agent \
    && install -d -o agent -g agent /work /home/agent/.codex

ENV HOME=/home/agent CODEX_HOME=/home/agent/.codex
USER agent
WORKDIR /work
