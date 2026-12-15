ARG BASE
FROM ${BASE}
ARG PNPM_VERSION

USER root
RUN npm install --global pnpm@${PNPM_VERSION} && npm cache clean --force \
    && install -d -o agent -g agent /opt/pnpm-store /work

ENV pnpm_config_store_dir=/opt/pnpm-store \
    NX_DAEMON=false NX_NO_CLOUD=true LEFTHOOK=0 CI=1

# The base workspace is installed into /work, where loopfab clones the source
# in place: tracked files come from the commit and the ignored node_modules
# stay, so an unchanged lockfile installs in well under a second. Store and
# node_modules share this layer, so the install hardlinks instead of copying.
COPY --chown=agent:agent workspace/ /work/
USER agent
WORKDIR /work
RUN pnpm install --frozen-lockfile --config.package-import-method=hardlink
