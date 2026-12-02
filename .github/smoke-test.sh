#!/usr/bin/env bash
# Starts the image next to a fake HA Vibecode Agent and a fake HTTPS MCP server and checks
# the MCP endpoint end to end. On CI the add-on's AppArmor profile is enforced.
set -euo pipefail
IMAGE="$1"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"

# AppArmor: load the add-on's profile like the Supervisor does and run the container under it
apparmor=()
if [ "$(cat /sys/module/apparmor/parameters/enabled 2>/dev/null || true)" = "Y" ]; then
  command -v apparmor_parser >/dev/null || sudo apt-get install -y -qq apparmor >/dev/null
  sudo apparmor_parser -r -W "$here/../mcp_gateway/apparmor.txt"
  apparmor=(--security-opt apparmor=mcp_gateway)
  echo "AppArmor profile mcp_gateway enforced"
elif [ -n "${CI:-}" ]; then
  echo "AppArmor is not available on this runner"; exit 1
else
  echo "AppArmor not available here, running without the profile"
fi
denials() {
  [ ${#apparmor[@]} -gt 0 ] || return 0
  sudo dmesg 2>/dev/null | grep 'apparmor="DENIED"' | grep 'profile="mcp_gateway' || true
}

cleanup() {
  echo "----- gateway log -----"
  docker logs mcpgw-test 2>&1 | sed -E 's#/private_[0-9a-f]+#/private_<secret>#' || true
  echo "----- AppArmor denials -----"
  denials
  docker rm -f mcpgw-test mcpgw-agent mcpgw-tls >/dev/null 2>&1 || true
  docker network rm mcpgw-net >/dev/null 2>&1 || true
}
trap cleanup EXIT

mkdir -p "$work/data" "$work/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=mcpgw-tls" \
  -keyout "$work/tls/key.pem" -out "$work/tls/cert.pem" 2>/dev/null
chmod 644 "$work/tls/"*.pem

docker network create mcpgw-net >/dev/null
docker run -d --name mcpgw-agent --network mcpgw-net -v "$here:/mock:ro" python:3.13-alpine python /mock/mock-agent.py >/dev/null
docker run -d --name mcpgw-tls --network mcpgw-net -v "$here:/mock:ro" -v "$work/tls:/tls:ro" python:3.13-alpine \
  python /mock/mock-mcp.py /tls/cert.pem /tls/key.pem >/dev/null
# wait until the fakes answer, so the gateway's start-up checks see them
for _ in $(seq 1 30); do
  docker exec mcpgw-agent wget -qO- http://127.0.0.1:8099/api/health >/dev/null 2>&1 \
    && docker exec mcpgw-tls python -c "import socket; socket.create_connection(('127.0.0.1', 8443), 1)" 2>/dev/null && break
  sleep 1
done

# extra servers: stdio with env, HTTPS with self-signed certificate (insecure) and token,
# the same without insecure (must be skipped), an npm server via npx, an unreachable HTTP
# one (failOpen) and an invalid one (duplicate name)
cat > "$work/data/options.json" <<'JSON'
{"ha_agent_key":"ci-key","ha_agent_url":"http://mcpgw-agent:8099","servers":[
  {"name":"extra","command":"home-assistant-mcp","env":"HA_AGENT_URL=http://mcpgw-agent:8099; HA_AGENT_KEY=ci-key"},
  {"name":"tls","url":"https://mcpgw-tls:8443/mcp","token":"tls-token","insecure":true},
  {"name":"strict","url":"https://mcpgw-tls:8443/mcp","token":"tls-token"},
  {"name":"denken","command":"npx -y @modelcontextprotocol/server-sequential-thinking"},
  {"name":"offline","url":"http://mcpgw-agent:9/mcp","token":"t"},
  {"name":"extra","url":"http://mcpgw-agent:8099/mcp"}]}
JSON
# --init like the Supervisor (init: true), no Supervisor token: the add-on has no Supervisor access
inlog() { docker logs mcpgw-test > "$work/log" 2>&1 || true; grep -q -- "$1" "$work/log"; }
docker run -d --name mcpgw-test --init "${apparmor[@]}" --network mcpgw-net -p 127.0.0.1:3000:3000 \
  -v "$work/data:/data" "$IMAGE" >/dev/null

secret=""
for _ in $(seq 1 60); do
  docker logs mcpgw-test > "$work/log" 2>&1 || true
  secret="$(grep -o '/private_[0-9a-f]\{64\}' "$work/log" | head -n1 || true)"
  if [ -n "$secret" ] && curl -s -o /dev/null http://127.0.0.1:3000/; then break; fi
  sleep 1
done
test -n "$secret" || { echo "no secret path in log"; exit 1; }
inlog "Agent Key accepted" || { echo "agent check line missing"; exit 1; }
inlog "Targets: homeassistant, extra, tls, strict, denken, offline$" || { echo "targets line wrong"; exit 1; }
inlog "Skipped server extra: name already used" || { echo "duplicate not skipped"; exit 1; }

# npx downloads the package once; do that before the first MCP session (runs under the same profile)
docker exec mcpgw-test sh -c 'timeout 180 npx -y @modelcontextprotocol/server-sequential-thinking </dev/null >/dev/null 2>&1' || true

code="$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:3000/mcp)"
echo "POST /mcp without secret path -> $code"
[ "$code" = "404" ] || { echo "expected 404 outside the secret path"; exit 1; }

url="http://127.0.0.1:3000${secret}"
hdr=(-H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream')
curl -s -D "$work/h" "${hdr[@]}" -X POST "$url" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}' > "$work/init"
sid="$(grep -i '^mcp-session-id:' "$work/h" | cut -d' ' -f2 | tr -d '\r')"
test -n "$sid" || { echo "no session id"; cat "$work/h" "$work/init"; exit 1; }
curl -s "${hdr[@]}" -H "Mcp-Session-Id: $sid" -X POST "$url" -d '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null
curl -s "${hdr[@]}" -H "Mcp-Session-Id: $sid" -X POST "$url" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' > "$work/tools"
tools() { grep -o "\"name\":\"$1_[a-z0-9_]*\"" "$work/tools" | sort -u | wc -l; }
echo "tools: homeassistant $(tools homeassistant), extra $(tools extra), tls $(tools tls), strict $(tools strict), denken $(tools denken), offline $(tools offline)"
[ "$(tools homeassistant)" -ge 50 ] || { echo "too few tools"; head -c 2000 "$work/tools"; exit 1; }
[ "$(tools extra)" -ge 50 ] || { echo "extra server missing"; exit 1; }
[ "$(tools tls)" -eq 1 ] || { echo "HTTPS server with insecure: true missing"; exit 1; }
[ "$(tools strict)" -eq 0 ] || { echo "self-signed certificate accepted without insecure"; exit 1; }
[ "$(tools denken)" -ge 1 ] || { echo "npx server missing"; exit 1; }
curl -s "${hdr[@]}" -H "Mcp-Session-Id: $sid" -X POST "$url" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"tls_ping","arguments":{}}}' > "$work/call"
grep -q pong "$work/call" || { echo "tls_ping failed"; cat "$work/call"; exit 1; }

# Webhook Proxy set up through the (fake) agent's add-on API, address shown in the gateway log
for _ in $(seq 1 30); do
  inlog "https://ci.ui.nabu.casa/api/webhook/mcp_ci" && break
  sleep 1
done
inlog "https://ci.ui.nabu.casa/api/webhook/mcp_ci" || { echo "claude.ai address not shown"; exit 1; }
inlog "Sign-in: with a Home Assistant account" || { echo "sign-in hint missing"; exit 1; }
docker exec mcpgw-agent wget -qO- http://127.0.0.1:8099/state > "$work/state"
python3 - "$work/state" "$secret" <<'PY'
import json, sys
state = json.load(open(sys.argv[1]))
opts = state["options"]
assert state["installed"] and state["state"] == "started", state
assert opts["mcp_server_url"].endswith(sys.argv[2]), opts
assert opts["mcp_port"] == 9583, "other options must be kept"
assert opts.get("enable_oauth") is True and opts.get("oauth_mode") == "ha_auth", opts
print("proxy calls:", ", ".join(state["calls"]))
PY

found="$(denials)"
if [ -n "$found" ]; then echo "AppArmor denied something:"; echo "$found"; exit 1; fi
echo "smoke test passed"
