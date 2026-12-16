#!/bin/sh
# Builds the agentgateway configuration from the add-on options and starts the gateway.
set -eu

DATA=/data
OPTIONS="$DATA/options.json"
opt() { jq -r --arg k "$1" '.[$k] // empty' "$OPTIONS"; }
say() { echo "[mcp-gateway] $*"; }

HA_AGENT_KEY="$(opt ha_agent_key)"
HA_AGENT_URL="$(opt ha_agent_url)"
SETUP_PROXY="$(jq -r 'if .setup_webhook_proxy == false then "false" else "true" end' "$OPTIONS")"
# Home Assistant derives this hostname from the agent's repository URL, so it is the same everywhere.
: "${HA_AGENT_URL:=http://a22e6bb0-home-assistant-cursor-agent:8099}"

if [ -z "$HA_AGENT_KEY" ]; then
  say "Agent Key is missing. Copy it from the HA Vibecode Agent's web UI into the Configuration tab, save, start again." >&2
  exit 1
fi

umask 077

# Secret path: random on first start, then kept. Only a reinstall creates a new one.
SECRET_FILE="$DATA/secret_path"
if [ ! -s "$SECRET_FILE" ]; then
  printf '/private_%s' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > "$SECRET_FILE"
fi
SECRET_PATH="$(cat "$SECRET_FILE")"
# Session key, so agentgateway does not write a generated one into its config file.
KEY_FILE="$DATA/session_key"
if [ ! -s "$KEY_FILE" ]; then
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$KEY_FILE"
fi

# Additional MCP servers from the option "servers": keep the valid ones, report the rest.
SERVERS="$(jq -c '
  reduce (.servers // [])[] as $s ({ok: [], skipped: [], seen: ["homeassistant", "ssh"]};
    ($s.name // "") as $n
    | (($s.url // "") != "") as $u
    | (($s.command // "") | test("\\S")) as $c
    | if $n == "" then .skipped += ["(no name): needs a name"]
      elif any(.seen[]; . == $n) then .skipped += [$n + ": name already used"]
      elif ($u and $c) then .skipped += [$n + ": set url or command, not both"]
      elif ($u or $c) | not then .skipped += [$n + ": needs url or command"]
      else .ok += [$s] | .seen += [$n] end)' "$OPTIONS")"
echo "$SERVERS" | jq -r '.skipped[]' | while IFS= read -r line; do say "Skipped server $line"; done

# Base config without rules. switch.mjs adds the rules of the grants and writes $CONFIG
# (JSON is valid YAML, so agentgateway reads it as its usual config and reloads it on every change).
BASE="$DATA/base.json"
CONFIG="$DATA/agentgateway.yaml"
echo "$SERVERS" | jq \
  --arg secret "$SECRET_PATH" --rawfile session "$KEY_FILE" --arg agent_url "$HA_AGENT_URL" --arg agent_key "$HA_AGENT_KEY" '
  def envmap: [split(";")[] | capture("^\\s*(?<k>[A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(?<v>.*?)\\s*$")] | map({(.k): .v}) | add // {};
  def target:
    if (.url // "") != "" then
      {name: .name}
      + (if (.url | test("/sse/?$")) then {sse: {host: .url}} else {mcp: {host: .url}} end)
      + ({policies: (
            (if (.token // "") != "" then {backendAuth: {key: .token}} else {} end)
            + (if (.url | test("^https://"; "i")) then
                {backendTLS: (if .insecure == true then {insecure: true} else {} end)}
              else {} end))}
         | if .policies == {} then {} else . end)
    else
      [.command | splits("\\s+") | select(. != "")] as $p
      | {name: .name, stdio: ({cmd: $p[0], args: $p[1:]}
          + (if (.env // "") != "" then {env: (.env | envmap)} else {} end))}
    end;
  {
    config: {adminAddr: "127.0.0.1:15000", readinessAddr: "127.0.0.1:15021", statsAddr: "127.0.0.1:15020",
            session: {key: ($session | rtrimstr("\n"))}},
    binds: [{port: 3000, listeners: [{routes: [{
      name: "claude",
      matches: [{path: {exact: $secret}}],
      backends: [{mcp: {
        prefixMode: "always",
        failureMode: "failOpen",
        targets: ([{name: "homeassistant", stdio: {cmd: "home-assistant-mcp",
                    env: {HA_AGENT_URL: $agent_url, HA_AGENT_KEY: $agent_key}}},
                  {name: "ssh", stdio: {cmd: "node", args: ["/ssh-mcp.mjs"]}}]
                  + (.ok | map(target)))
      }}]
    }]}]}]
  }' > "$BASE"
node /switch.mjs render

node /check-agent.mjs "$HA_AGENT_URL" "$HA_AGENT_KEY" || true

INTERNAL_URL="http://$(cat /proc/sys/kernel/hostname):3000${SECRET_PATH}"
say "Targets: $(echo "$SERVERS" | jq -r '["homeassistant", "ssh"] + (.ok | map(.name)) | join(", ")')"
say "------------------------------------------------------------"
say "mcp_server_url for the Webhook Proxy:"
say "${INTERNAL_URL}"
say "------------------------------------------------------------"

# installs and configures the Webhook Proxy in the background, through the HA Vibecode Agent
if [ "$SETUP_PROXY" = "true" ]; then
  HA_AGENT_URL="$HA_AGENT_URL" HA_AGENT_KEY="$HA_AGENT_KEY" node /setup-proxy.mjs "$INTERNAL_URL" &
fi
unset SUPERVISOR_TOKEN HASSIO_TOKEN 2>/dev/null || true
# grants: page "MCP Freigaben" (Ingress), tool catalog, expiry, SSH certificates
node /switch.mjs serve &
exec agentgateway -f "$CONFIG"
