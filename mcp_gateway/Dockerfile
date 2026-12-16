# MCP Gateway: agentgateway plus the MCP client of the HA Vibecode Agent (stdio)
ARG AGW_VERSION=v1.7.0
FROM cr.agentgateway.dev/agentgateway:${AGW_VERSION} AS agentgateway

# agentgateway 1.7.0 needs glibc 2.39 or newer:
# Debian 13 (trixie) works, Debian 12 (bookworm) and Alpine do not.
FROM node:24-trixie-slim

ARG HA_MCP_VERSION=3.2.32
ARG BUILD_VERSION=dev
ARG BUILD_ARCH=amd64

LABEL io.hass.type="addon" \
      io.hass.name="MCP Gateway" \
      io.hass.version="${BUILD_VERSION}" \
      io.hass.arch="${BUILD_ARCH}" \
      org.opencontainers.image.source="https://github.com/axelcypher/hassio-mcp-gateway" \
      org.opencontainers.image.licenses="MIT"

RUN apt-get update \
    && apt-get install -y --no-install-recommends jq ca-certificates openssh-client \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --omit=dev --no-audit --no-fund \
        "@coolver/home-assistant-mcp@${HA_MCP_VERSION}" \
    && npm cache clean --force

COPY --from=agentgateway /app/agentgateway /usr/local/bin/agentgateway
# fails the build if the binary does not run on this base image
RUN agentgateway --version

COPY check-agent.mjs setup-proxy.mjs switch.mjs ssh-mcp.mjs /
COPY run.sh /run.sh
RUN sed -i 's/\r$//' /run.sh && chmod a+x /run.sh

CMD ["/run.sh"]
