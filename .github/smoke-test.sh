#!/usr/bin/env bash
# Starts the image next to a fake HA Vibecode Agent and checks the MCP endpoint end to end.
set -euo pipefail
IMAGE="$1"
work="$(mktemp -d)"
cleanup() {
  echo "----- gateway log -----"
  docker logs mcpgw-test 2>&1 | sed -E 's#/private_[0-9a-f]+#/private_<secret>#' || true
  docker rm -f mcpgw-test mcpgw-agent >/dev/null 2>&1 || true
  docker network rm mcpgw-net >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create mcpgw-net >/dev/null
docker run -d --name mcpgw-agent --network mcpgw-net python:3.13-alpine python -c '
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        ok = self.path.startswith("/api/health") or self.headers.get("Authorization") == "Bearer ci-key"
        self.send_response(200 if ok else 401)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "healthy", "version": "ci"}).encode())
HTTPServer(("0.0.0.0", 8099), H).serve_forever()
' >/dev/null
# wait until the fake agent answers, so the gateway's start-up check sees it
for _ in $(seq 1 30); do
  docker exec mcpgw-agent wget -qO- http://127.0.0.1:8099/api/health >/dev/null 2>&1 && break
  sleep 1
done

mkdir -p "$work/data"
echo '{"ha_agent_key":"ci-key","ha_agent_url":"http://mcpgw-agent:8099"}' > "$work/data/options.json"
docker run -d --name mcpgw-test --network mcpgw-net -p 127.0.0.1:3000:3000 -v "$work/data:/data" "$IMAGE" >/dev/null

secret=""
for _ in $(seq 1 60); do
  secret="$(docker logs mcpgw-test 2>&1 | grep -o '/private_[0-9a-f]\{64\}' | head -n1 || true)"
  if [ -n "$secret" ] && curl -s -o /dev/null http://127.0.0.1:3000/; then break; fi
  sleep 1
done
test -n "$secret" || { echo "no secret path in log"; exit 1; }
docker logs mcpgw-test 2>&1 | grep -q "Agent Key accepted" || { echo "agent check line missing"; exit 1; }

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
echo "smoke test passed"
