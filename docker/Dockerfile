# The factory in a container that works by itself: docs/linux-docker.md. For amd64 and arm64.
# From the root of the repository: docker build -f docker/Dockerfile -t factory-kit .
# It holds what the factory needs, not what your projects need: put that in an image of your own on
# top of this one (FROM factory-kit).
FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

# tini is the first process: it passes a stop on and buries what agents leave behind.
# procps: ps, which the factory asks who still runs. lsof: whether another program has the port of the app
# that the tester uses.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git jq lsof procps tini \
 && rm -rf /var/lib/apt/lists/*

# To raise it: a version of https://github.com/cli/cli/releases, with the two sums for
# linux_amd64.tar.gz and linux_arm64.tar.gz in its checksums.txt. (gh's apt repository keeps only the
# newest version, so a pin there would break the build.)
ARG GH_VERSION=2.108.0
ARG GH_SHA256_AMD64=09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e
ARG GH_SHA256_ARM64=46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02
RUN arch="$(dpkg --print-architecture)" \
 && case "$arch" in amd64) sum="$GH_SHA256_AMD64" ;; arm64) sum="$GH_SHA256_ARM64" ;; *) echo "no gh for $arch" >&2; exit 1 ;; esac \
 && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${arch}.tar.gz" -o /tmp/gh.tar.gz \
 && echo "$sum  /tmp/gh.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/gh.tar.gz -C /tmp && install -m 755 "/tmp/gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/local/bin/gh \
 && rm -rf /tmp/gh*

# To raise it: "npm view @anthropic-ai/claude-code version" prints the newest one.
ARG CLAUDE_CODE_VERSION=2.1.358
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force

ENV LANG=C.UTF-8 \
    DISABLE_AUTOUPDATER=1 \
    IMAGE_CLAUDE_DIR=/opt/claude \
    CLAUDE_CONFIG_DIR=/data/claude \
    FACTORY_HUB_DIR=/data/hub \
    FACTORY_KIT_DIR=/opt/factory-kit \
    FACTORY_WORKTREE_ROOT=/data/worktrees

# git asks gh, and gh takes GH_TOKEN when it runs: no token is ever written down here.
RUN git config --system credential.https://github.com.helper '!gh auth git-credential' \
 && mkdir -p /data/repos /data/worktrees /data/hub /data/claude \
 && chown node:node /data/*

# The kit and the plugins belong to root: an agent runs as node, and must not change the guard and the
# checks that watch it. docker/entrypoint.sh links the plugins into the volume.
COPY . /opt/factory-kit
RUN export CLAUDE_CONFIG_DIR="$IMAGE_CLAUDE_DIR" \
 && claude plugin marketplace add anthropics/claude-plugins-official \
 && claude plugin marketplace add /opt/factory-kit \
 && claude plugin install factory@factory-kit \
 && claude plugin list \
 && chmod -R u=rwX,go=rX /opt/claude /opt/factory-kit \
 && install -m 755 /opt/factory-kit/bin/factory /usr/local/bin/factory \
 && echo '. /opt/factory-kit/docker/tokens.sh' >> /etc/bash.bashrc
USER node

WORKDIR /data/repos
HEALTHCHECK --interval=1m --timeout=30s --start-period=2m CMD ["factory", "loop", "health"]
ENTRYPOINT ["tini", "--", "/opt/factory-kit/docker/entrypoint.sh"]
CMD ["loop"]
