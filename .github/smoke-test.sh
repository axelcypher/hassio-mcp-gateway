#!/usr/bin/env bash
# Starts the image next to a fake HA Vibecode Agent and checks the MCP endpoint end to end.
set -euo pipefail
IMAGE="$1"
work="$(mktemp -d)"
cleanup() {
  echo "----- gateway log -----"
  docker logs mcpgw-test 2>&1 | sed -E 's#/private_[0-9a-f]+#/private_<secret>#' || true
  docker rm -f mcpgw-test mcpgw-agent mcpgw-supervisor >/dev/null 2>&1 || true
  docker network rm mcpgw-net >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create mcpgw-net >/dev/null
here="$(cd "$(dirname "$0")" && pwd)"
docker run -d --name mcpgw-agent --network mcpgw-net -v "$here:/mock:ro" python:3.13-alpine python /mock/mock-agent.py >/dev/null
docker run -d --name mcpgw-supervisor --network mcpgw-net -v "$here:/mock:ro" python:3.13-alpine python /mock/mock-supervisor.py >/dev/null
# wait until both fakes answer, so the gateway's start-up checks see them
for _ in $(seq 1 30); do
  docker exec mcpgw-agent wget -qO- http://127.0.0.1:8099/api/health >/dev/null 2>&1 \
    && docker exec mcpgw-supervisor wget -qO- http://127.0.0.1/state >/dev/null 2>&1 && break
  sleep 1
done

mkdir -p "$work/data"
# extra servers: a working stdio one (with env), an unreachable HTTP one (failOpen) and an invalid one
cat > "$work/data/options.json" <<'JSON'
{"ha_agent_key":"ci-key","ha_agent_url":"http://mcpgw-agent:8099","servers":[
  {"name":"extra","command":"home-assistant-mcp","env":"HA_AGENT_URL=http://mcpgw-agent:8099; HA_AGENT_KEY=ci-key"},
  {"name":"offline","url":"http://mcpgw-agent:9/mcp","token":"t"},
  {"name":"extra","url":"http://mcpgw-agent:8099/mcp"}]}
JSON
docker run -d --name mcpgw-test --network mcpgw-net -p 127.0.0.1:3000:3000 -v "$work/data:/data" \
  -e SUPERVISOR_TOKEN=ci-token -e SUPERVISOR_URL=http://mcpgw-supervisor "$IMAGE" >/dev/null

secret=""
for _ in $(seq 1 60); do
  secret="$(docker logs mcpgw-test 2>&1 | grep -o '/private_[0-9a-f]\{64\}' | head -n1 || true)"
  if [ -n "$secret" ] && curl -s -o /dev/null http://127.0.0.1:3000/; then break; fi
  sleep 1
done
test -n "$secret" || { echo "no secret path in log"; exit 1; }
docker logs mcpgw-test 2>&1 | grep -q "Agent Key accepted" || { echo "agent check line missing"; exit 1; }
docker logs mcpgw-test 2>&1 | grep -q "Targets: homeassistant, extra, offline$" || { echo "targets line wrong"; exit 1; }
docker logs mcpgw-test 2>&1 | grep -q "Skipped server extra: name already used" || { echo "duplicate not skipped"; exit 1; }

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
count="$(grep -o '"name":"homeassistant_[a-z0-9_]*"' "$work/tools" | sort -u | wc -l)"
echo "homeassistant tools: $count"
[ "$count" -ge 50 ] || { echo "too few tools"; head -c 2000 "$work/tools"; exit 1; }
extra="$(grep -o '"name":"extra_[a-z0-9_]*"' "$work/tools" | sort -u | wc -l)"
echo "extra tools (second server, offline one skipped): $extra"
[ "$extra" -ge 50 ] || { echo "extra server missing"; exit 1; }
# Webhook Proxy set up through the (fake) Supervisor, address shown in the gateway log
for _ in $(seq 1 30); do
  docker logs mcpgw-test 2>&1 | grep -q "https://ci.ui.nabu.casa/api/webhook/mcp_ci" && break
  sleep 1
done
docker logs mcpgw-test 2>&1 | grep -q "https://ci.ui.nabu.casa/api/webhook/mcp_ci" || { echo "claude.ai address not shown"; exit 1; }
docker exec mcpgw-supervisor wget -qO- http://127.0.0.1/state > "$work/state"
python3 - "$work/state" "$secret" <<'PY'
import json, sys
state = json.load(open(sys.argv[1]))["data"]
assert state["installed"] and state["state"] == "started", state
assert state["options"]["mcp_server_url"].endswith(sys.argv[2]), state["options"]
assert state["options"]["mcp_port"] == 9583, "other options must be kept"
print("proxy calls:", ", ".join(state["calls"]))
PY
# the Supervisor token must not reach agentgateway or its children
leaks="$(docker exec mcpgw-test sh -c 'for p in /proc/[0-9]*; do tr "\0" "\n" < $p/environ 2>/dev/null; done | grep -c "^SUPERVISOR_TOKEN=" || true')"
pid1="$(docker exec mcpgw-test sh -c 'tr "\0" "\n" < /proc/1/environ | grep -c "^SUPERVISOR_TOKEN=" || true')"
echo "processes with SUPERVISOR_TOKEN: $leaks (agentgateway: $pid1)"
[ "$pid1" = "0" ] || { echo "agentgateway has the Supervisor token"; exit 1; }

echo "smoke test passed"
