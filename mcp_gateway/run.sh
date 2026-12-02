#!/bin/sh
# Builds the agentgateway configuration from the add-on options and starts the gateway.
set -eu

DATA=/data
OPTIONS="$DATA/options.json"
opt() { jq -r --arg k "$1" '.[$k] // empty' "$OPTIONS"; }

HA_AGENT_KEY="$(opt ha_agent_key)"
HA_AGENT_URL="$(opt ha_agent_url)"
OBSIDIAN_URL="$(opt obsidian_url)"
OBSIDIAN_TOKEN="$(opt obsidian_token)"
# Home Assistant derives this hostname from the agent's repository URL, so it is the same everywhere.
: "${HA_AGENT_URL:=http://a22e6bb0-home-assistant-cursor-agent:8099}"

if [ -z "$HA_AGENT_KEY" ]; then
  echo "[mcp-gateway] Agent Key is missing. Copy it from the HA Vibecode Agent's web UI into the Configuration tab, save, start again." >&2
  exit 1
fi

umask 077

# Secret path: random on first start, then kept. Only a reinstall creates a new one.
SECRET_FILE="$DATA/secret_path"
if [ ! -s "$SECRET_FILE" ]; then
  printf '/private_%s' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > "$SECRET_FILE"
fi
SECRET_PATH="$(cat "$SECRET_FILE")"

CONFIG="$DATA/agentgateway.yaml"
cat > "$CONFIG" <<CFG
config:
  adminAddr: 127.0.0.1:15000
binds:
  - port: 3000
    listeners:
      - routes:
          - name: claude
            matches:
              - path:
                  exact: ${SECRET_PATH}
            backends:
              - mcp:
                  prefixMode: always
                  failureMode: failOpen
                  targets:
                    - name: homeassistant
                      stdio:
                        cmd: home-assistant-mcp
CFG

if [ -n "$OBSIDIAN_URL" ]; then
  cat >> "$CONFIG" <<CFG
                    - name: obsidian
                      mcp:
                        host: ${OBSIDIAN_URL}
CFG
  if [ -n "$OBSIDIAN_TOKEN" ]; then
    printf '%s' "$OBSIDIAN_TOKEN" > "$DATA/obsidian_token"
    cat >> "$CONFIG" <<CFG
                      policies:
                        backendAuth:
                          key:
                            file: $DATA/obsidian_token
CFG
  fi
fi

# the MCP client of the HA Vibecode Agent reads HA_AGENT_URL and HA_AGENT_KEY from the environment
export HA_AGENT_URL HA_AGENT_KEY
node /check-agent.mjs "$HA_AGENT_URL" "$HA_AGENT_KEY" || true

echo "[mcp-gateway] Targets: homeassistant${OBSIDIAN_URL:+, obsidian}"
echo "[mcp-gateway] ------------------------------------------------------------"
echo "[mcp-gateway] mcp_server_url for the Webhook Proxy:"
echo "[mcp-gateway] http://$(cat /proc/sys/kernel/hostname):3000${SECRET_PATH}"
echo "[mcp-gateway] ------------------------------------------------------------"
exec agentgateway -f "$CONFIG"
