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
  docker rm -f mcpgw-test mcpgw-agent mcpgw-tls mcpgw-pve >/dev/null 2>&1 || true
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
# MCP_SWITCH_ALLOW: the grants page answers only the Supervisor's Ingress proxy; the test calls it from inside
docker run -d --name mcpgw-test --init "${apparmor[@]}" --network mcpgw-net -p 127.0.0.1:3000:3000 \
  -e MCP_SWITCH_ALLOW=127.0.0.1 -v "$work/data:/data" "$IMAGE" >/dev/null

secret=""
for _ in $(seq 1 60); do
  docker logs mcpgw-test > "$work/log" 2>&1 || true
  secret="$(grep -o '/private_[0-9a-f]\{64\}' "$work/log" | head -n1 || true)"
  if [ -n "$secret" ] && curl -s -o /dev/null http://127.0.0.1:3000/; then break; fi
  sleep 1
done
test -n "$secret" || { echo "no secret path in log"; exit 1; }
inlog "Agent Key accepted" || { echo "agent check line missing"; exit 1; }
inlog "Targets: homeassistant, ssh, extra, tls, strict, denken, offline$" || { echo "targets line wrong"; exit 1; }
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
[ "$(tools ssh)" -eq 2 ] || { echo "ssh tools missing"; exit 1; }

# ----- grants: by default only reading -----
mcall() { # name, arguments (JSON) -> $work/call
  curl -s "${hdr[@]}" -H "Mcp-Session-Id: $sid" -X POST "$url" \
    -d "{\"jsonrpc\":\"2.0\",\"id\":$RANDOM,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":$2}}" > "$work/call"
}
page() { # action, form fields (a=b&c=d): POST to the grants page from inside the container
  docker exec mcpgw-test node -e 'fetch("http://127.0.0.1:8099/"+process.argv[1],{method:"POST",redirect:"manual",
    headers:{"Content-Type":"application/x-www-form-urlencoded","X-Remote-User-Display-Name":"CI"},body:process.argv[2]})
    .then(r=>{if(r.status!==303)process.exit(1)})' "$1" "$2"
}
expect() { # name, arguments, "allowed"|"blocked": waits until the gateway has reloaded its rules
  for _ in $(seq 1 20); do
    mcall "$1" "$2"
    if grep -q 'unknown resource' "$work/call"; then got=blocked; else got=allowed; fi
    [ "$got" = "$3" ] && return 0
    sleep 1
  done
  echo "$1: expected $3, got $got"; cat "$work/call"; exit 1
}
for _ in $(seq 1 60); do inlog "Grants: tool catalog read" && break; sleep 2; done
inlog "Grants: tool catalog read" || { echo "tool catalog not read"; exit 1; }
code="$(docker exec mcpgw-agent wget -qO- http://mcpgw-test:8099/ 2>&1 || true)"
echo "$code" | grep -q "403" || { echo "grants page answers other addresses: $code"; exit 1; }
expect tls_ping '{}' blocked
expect homeassistant_ha_restart_addon '{"slug":"x"}' blocked
expect ssh_hosts '{}' allowed
expect ssh_exec '{"host":"pve","command":"id"}' blocked
page grant 'kind=server&name=tls&minutes=30'
expect tls_ping '{}' allowed
grep -q pong "$work/call" || { echo "tls_ping failed"; cat "$work/call"; exit 1; }
page end 'kind=server&name=tls'
expect tls_ping '{}' blocked
page class 'target=tls&tool=ping&cls=lesen'
expect tls_ping '{}' allowed
page grant 'kind=addons&name=addons&minutes=30'
expect homeassistant_ha_restart_addon '{"slug":"x"}' allowed
page end 'kind=addons&name=addons'
expect homeassistant_ha_restart_addon '{"slug":"x"}' blocked

# ----- root SSH with a short-lived certificate on a fake Proxmox host -----
docker run -d --name mcpgw-pve --network mcpgw-net debian:trixie-slim sleep infinity >/dev/null
docker exec mcpgw-pve sh -c 'apt-get update -qq && apt-get install -y -qq openssh-server >/dev/null 2>&1 && mkdir -p /run/sshd'
pve_ip="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' mcpgw-pve)"
page host-add "name=pve&address=$pve_ip&port=22"
# setup command exactly as the page shows it (no systemd in the container: reload replaced by starting sshd)
docker exec mcpgw-test node -e 'fetch("http://127.0.0.1:8099/").then(r=>r.text()).then(t=>{const m=t.match(/<pre>([^<]*sshd -t[^<]*)<\/pre>/);
  if(!m)process.exit(1);process.stdout.write(m[1].replace(/&#(\d+);/g,(_,c)=>String.fromCharCode(c)))})' > "$work/setup.sh"
grep -q 'TrustedUserCAKeys' "$work/setup.sh" || { echo "setup command missing on the page"; exit 1; }
sed -i 's/systemctl reload ssh/true/' "$work/setup.sh"
docker exec -i mcpgw-pve sh < "$work/setup.sh" | grep -q OK || { echo "setup command failed"; exit 1; }
docker exec -d mcpgw-pve /usr/sbin/sshd -D -e
sleep 2
expect ssh_exec '{"host":"pve","command":"id -un"}' blocked
page grant 'kind=ssh&name=pve&minutes=30'
expect ssh_exec '{"host":"pve","command":"id -un"}' allowed
grep -q 'exit 0\\nroot' "$work/call" || { echo "root command failed"; cat "$work/call"; exit 1; }
docker exec mcpgw-test ssh-keygen -L -f /data/ssh/grants/pve/key-cert.pub > "$work/cert"
grep -q 'mcp-pve' "$work/cert" && grep -q 'Valid: from' "$work/cert" || { echo "certificate wrong"; cat "$work/cert"; exit 1; }
page end 'kind=ssh&name=pve'
expect ssh_exec '{"host":"pve","command":"id -un"}' blocked
docker exec mcpgw-test test ! -e /data/ssh/grants/pve/key || { echo "key not deleted after the grant"; exit 1; }
docker exec mcpgw-test grep -q 'Root-SSH pve beendet' /data/audit.log || { echo "audit entry missing"; exit 1; }
echo "grants ok"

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
