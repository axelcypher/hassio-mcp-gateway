# Fake HA Vibecode Agent for the smoke test: health/auth check of check-agent.mjs and
# just enough of the agent's /api/addons API for setup-proxy.mjs (Webhook Proxy).
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit
import json

REPO = "https://github.com/homeassistant-ai/ha-mcp"
SLUG = "81f33d0f_ha_mcp_webhook_proxy"
state = {"repo": False, "installed": False, "state": "unknown",
         "options": {"remote_url": "", "mcp_server_url": "", "mcp_port": 9583, "debug_logging": False},
         "calls": []}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_any(self, method):
        url = urlsplit(self.path)
        p = url.path
        if p == "/state":
            return self.reply(200, state)
        if p.startswith("/api/health"):
            return self.reply(200, {"status": "healthy", "version": "ci"})
        if self.headers.get("Authorization") != "Bearer ci-key":
            return self.reply(401, {"detail": "invalid key"})
        if not p.startswith("/api/addons/"):
            return self.reply(200, {"status": "healthy", "version": "ci"})
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}") if length else {}
        state["calls"].append(f"{method} {p}")
        a = p[len("/api/addons"):]
        ok = lambda data=None, **extra: self.reply(200, {"success": True, "message": "ok", "data": data or {}, **extra})
        if method == "GET" and a == "/store":
            addons = [{"slug": "core_ssh", "installed": True}]
            if state["repo"]:
                addons.append({"slug": SLUG, "installed": state["installed"]})
            return ok({"addons": addons})
        if method == "POST" and a == "/repositories/add":
            state["repo"] = body.get("repository_url") == REPO
            return ok()
        if method == "POST" and a == f"/{SLUG}/install":
            state["installed"] = True
            return ok()
        if method == "GET" and a == f"/{SLUG}/info":
            return ok({"options": state["options"], "state": state["state"]})
        if method == "POST" and a == f"/{SLUG}/options":
            state["options"] = body["options"]
            return ok()
        if method == "POST" and a in (f"/{SLUG}/start", f"/{SLUG}/restart"):
            state["state"] = "started"
            return ok()
        if method == "GET" and a == f"/{SLUG}/logs":
            text = ""
            if state["state"] == "started":
                text = ("[INFO] Starting Webhook Proxy for HA MCP...\n"
                        "[INFO]   MCP Server URL (remote): https://ci.ui.nabu.casa/api/webhook/mcp_ci\n")
            return self.reply(200, {"success": True, "logs": text})
        # the real agent answers HTTP 200 with success false
        return self.reply(200, {"success": False, "message": f"unknown {method} {a}"})

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")

    def log_message(self, *args):
        pass


HTTPServer(("0.0.0.0", 8099), Handler).serve_forever()
