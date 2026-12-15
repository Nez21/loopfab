ARG BASE
FROM ${BASE}
ARG PNPM_VERSION

USER root
RUN npm install --global pnpm@${PNPM_VERSION} && npm cache clean --force \
    && install -d -o agent -g agent /opt/pnpm-store

ENV pnpm_config_store_dir=/opt/pnpm-store \
    NX_DAEMON=false NX_NO_CLOUD=true LEFTHOOK=0 CI=1

COPY --chown=agent:agent workspace/ /tmp/workspace/
USER agent
RUN cd /tmp/workspace && pnpm fetch && rm -rf /tmp/workspace
WORKDIR /work
