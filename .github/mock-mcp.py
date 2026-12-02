# Minimal MCP server over HTTPS with a self-signed certificate (Streamable HTTP, JSON
# answers) for the smoke test of "insecure: true". Needs the bearer token "tls-token".
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import ssl
import sys


class Handler(BaseHTTPRequestHandler):
    def send(self, code, data=None, headers=None):
        body = json.dumps(data).encode() if data is not None else b""
        self.send_response(code)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        if data is not None:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.send(405)

    def do_DELETE(self):
        self.send(200)

    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer tls-token":
            return self.send(401, {"error": "unauthorized"})
        length = int(self.headers.get("Content-Length") or 0)
        msg = json.loads(self.rfile.read(length) or b"{}")
        method, mid = msg.get("method"), msg.get("id")
        if mid is None:
            return self.send(202)
        if method == "initialize":
            result = {"protocolVersion": msg["params"].get("protocolVersion", "2025-06-18"),
                      "capabilities": {"tools": {}},
                      "serverInfo": {"name": "ci-tls", "version": "1"}}
            return self.send(200, {"jsonrpc": "2.0", "id": mid, "result": result},
                             {"Mcp-Session-Id": "ci-tls-session"})
        if method == "tools/list":
            tools = [{"name": "ping", "description": "Answers pong",
                      "inputSchema": {"type": "object", "properties": {}}}]
            return self.send(200, {"jsonrpc": "2.0", "id": mid, "result": {"tools": tools}})
        if method == "tools/call":
            content = [{"type": "text", "text": "pong"}]
            return self.send(200, {"jsonrpc": "2.0", "id": mid, "result": {"content": content}})
        return self.send(200, {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "unknown method"}})

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("0.0.0.0", 8443), Handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(sys.argv[1], sys.argv[2])
server.socket = ctx.wrap_socket(server.socket, server_side=True)
server.serve_forever()
