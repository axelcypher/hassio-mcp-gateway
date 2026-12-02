# Fake HA Vibecode Agent for the smoke test: /api/health and a key check.
from http.server import BaseHTTPRequestHandler, HTTPServer
import json


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        ok = self.path.startswith("/api/health") or self.headers.get("Authorization") == "Bearer ci-key"
        self.send_response(200 if ok else 401)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "healthy", "version": "ci"}).encode())


HTTPServer(("0.0.0.0", 8099), Handler).serve_forever()
