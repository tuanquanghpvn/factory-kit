# For tests/docker/container.sh: what a run needs, with the fake claude. From the root of the repository.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git jq procps && rm -rf /var/lib/apt/lists/*
COPY tests/fake/claude /opt/fkrun/fake-claude
COPY tests/docker/fkrun/claude /usr/local/bin/claude
COPY tests/docker/fkrun/escape.sh /opt/fkrun/escape.sh
RUN chmod 755 /opt/fkrun/fake-claude /usr/local/bin/claude && mkdir -m 1777 /opt/fkrun/state
ENV FAKE_CLAUDE_DIR=/opt/fkrun/state FAKE_SCENARIO=good
