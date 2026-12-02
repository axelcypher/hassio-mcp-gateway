# Fake Supervisor API for the smoke test: just enough for setup-proxy.mjs.
from http.server import BaseHTTPRequestHandler, HTTPServer
import json

SLUG = "81f33d0f_ha_mcp_webhook_proxy"
state = {"repo": False, "installed": False, "state": "unknown",
         "options": {"remote_url": "", "mcp_server_url": "", "mcp_port": 9583, "debug_logging": False},
         "calls": []}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data=None, text=None):
        body = text.encode() if text is not None else json.dumps({"result": "ok", "data": data or {}}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/plain" if text is not None else "application/json")
        self.end_headers()
        self.wfile.write(body)

    def handle_any(self, method):
        if self.path == "/state":
            return self.reply(200, state)
        if self.headers.get("Authorization") != "Bearer ci-token":
            return self.reply(401, text="unauthorized")
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}") if length else {}
        state["calls"].append(f"{method} {self.path}")
        p = self.path
        if method == "GET" and p == "/store":
            addons = [{"slug": "core_ssh", "installed": True}]
            if state["repo"]:
                addons.append({"slug": SLUG, "installed": state["installed"]})
            return self.reply(200, {"addons": addons})
        if method == "POST" and p == "/store/repositories":
            state["repo"] = body.get("repository") == "https://github.com/homeassistant-ai/ha-mcp"
            return self.reply(200)
        if method == "POST" and p == f"/store/addons/{SLUG}/install":
            state["installed"] = True
            return self.reply(200)
        if method == "GET" and p == f"/addons/{SLUG}/info":
            return self.reply(200, {"options": state["options"], "state": state["state"]})
        if method == "POST" and p == f"/addons/{SLUG}/options":
            state["options"] = body["options"]
            return self.reply(200)
        if method == "POST" and p in (f"/addons/{SLUG}/start", f"/addons/{SLUG}/restart"):
            state["state"] = "started"
            return self.reply(200)
        if method == "GET" and p == f"/addons/{SLUG}/logs":
            text = ""
            if state["state"] == "started":
                text = ("[INFO] Starting Webhook Proxy for HA MCP...\n"
                        "[INFO]   MCP Server URL (remote): https://ci.ui.nabu.casa/api/webhook/mcp_ci\n")
            return self.reply(200, text=text)
        return self.reply(404, text="not found")

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")


HTTPServer(("0.0.0.0", 80), Handler).serve_forever()
