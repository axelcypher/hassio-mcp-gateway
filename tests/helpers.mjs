// Shared helpers. The scripts of the add-on run unchanged, each test in its own data folder, and only talk to
// fakes on 127.0.0.1. Run: node --test tests/*.test.mjs (Linux, Node 20 or newer, jq, ssh-keygen)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

export const ADDON = fileURLToPath(new URL("../mcp_gateway/", import.meta.url));
const PRELOAD = new URL("./preload.mjs", import.meta.url).href;

// A known bug: the test describes the right behaviour and is expected to fail until the bug is fixed. After
// that it fails for real, so that the marker is removed.
export function bug(id, title, fn) {
  test(title, async (t) => {
    try {
      await fn(t);
    } catch (e) {
      t.todo(`BUG ${id}`);
      throw e;
    }
    throw new Error(`BUG ${id} does not occur any more, turn this into a normal test`);
  });
}

// Cleans up after the test, the latest first: a script has to end before its data folder is deleted.
const cleanups = new WeakMap();
function cleanUp(t, fn) {
  if (!cleanups.has(t)) {
    cleanups.set(t, []);
    t.after(async () => { for (const f of cleanups.get(t).reverse()) await f(); });
  }
  cleanups.get(t).push(fn);
}

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-gateway-"));
  cleanUp(t, () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export async function until(check, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await check();
    if (r) return r;
    if (Date.now() > end) assert.fail(`waited in vain for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);
export const inMinutes = (m) => new Date(Date.now() + m * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");

// Starts a script of the add-on. `out` collects its output, `done` resolves with the exit code, `waits` shortens
// waits of the script (see preload.mjs).
export function start(t, script, args, { env = {}, waits = {} } = {}) {
  const p = spawn(process.execPath, ["--import", PRELOAD, path.join(ADDON, script), ...args], {
    env: { PATH: process.env.PATH, TEST_CATALOG: "http://127.0.0.1:1/", TEST_WAITS: JSON.stringify(waits), ...env },
    stdio: ["pipe", "pipe", "pipe", "ipc"],
  });
  p.out = "";
  p.stdout.on("data", (d) => { p.out += d; });
  p.stderr.on("data", (d) => { p.out += d; });
  p.done = new Promise((resolve) => { p.on("close", resolve); });
  cleanUp(t, () => {
    p.kill("SIGKILL");
    return p.done;
  });
  return p;
}

// ---------- gateway rules ----------
const RULE_TOKENS = /"(?:[^"\\]|\\.)*"|==|\[|\]/g;
const JS = { "==": "===", "[": "names(", "]": ")" };
const names = (...list) => Object.assign(Object.create(null), Object.fromEntries(list.map((n) => [n, true])));

// Evaluates mcpAuthorization rules (CEL) like agentgateway: the call passes when one allow rule is true, a rule
// that asks for something the request does not have (a tool in tools/list) does not count.
export function allowed(rules, call, { at = new Date(), method = "tools/call" } = {}) {
  const [target, tool] = call ? call.split(/:(.*)/s) : [];
  const mcp = { methodName: method, ...(call && { tool: { target, name: tool } }) };
  return rules.some((rule) => {
    assert.deepEqual(Object.keys(rule), ["allow"]);
    const js = rule.allow.replace(RULE_TOKENS, (m) => JS[m] ?? m);
    const evaluate = new Function("mcp", "request", "timestamp", "names", `return ${js};`);
    try {
      return evaluate(mcp, { startTime: at }, (d) => new Date(d), names) === true;
    } catch (e) {
      if (e instanceof TypeError) return false;
      throw e;
    }
  });
}

// ---------- page "MCP Freigaben" ----------
export function base(servers) {
  const targets = ["homeassistant", "ssh", ...servers].map((name) => ({ name, stdio: { cmd: "true" } }));
  return { config: { adminAddr: "127.0.0.1:15000" }, binds: [{ port: 3000, listeners: [{ routes: [{ name: "claude",
    matches: [{ path: { exact: "/private_test" } }], backends: [{ mcp: { prefixMode: "always", failureMode: "failOpen", targets } }] }] }] }] };
}

// Data folder of the add-on with the given servers, state (switch.json) and tools (catalog.json).
export function dataDir(t, { servers = [], state, tools } = {}) {
  const dir = tempDir(t);
  fs.writeFileSync(`${dir}/base.json`, JSON.stringify(base(servers)));
  if (state) fs.writeFileSync(`${dir}/switch.json`, JSON.stringify(state));
  if (tools) fs.writeFileSync(`${dir}/catalog.json`, JSON.stringify({ at: "2026-01-01T00:00:00Z", tools }));
  return dir;
}

export class Page {
  constructor(dir, process, port) {
    Object.assign(this, { dir, process, url: `http://127.0.0.1:${port}/` });
  }

  get state() { return JSON.parse(fs.readFileSync(`${this.dir}/switch.json`, "utf8")); }
  get audit() { return fs.existsSync(`${this.dir}/audit.log`) ? fs.readFileSync(`${this.dir}/audit.log`, "utf8") : ""; }
  get config() { return JSON.parse(fs.readFileSync(`${this.dir}/agentgateway.yaml`, "utf8")); }
  get rules() { return this.config.binds[0].listeners[0].routes[0].policies.mcpAuthorization.rules; }
  allowed(call, options) { return allowed(this.rules, call, options); }

  async html() {
    const r = await fetch(this.url);
    assert.equal(r.status, 200);
    return r.text();
  }

  // Sends a form of the page like the browser behind Home Assistant does.
  async post(action, fields = {}, headers = {}) {
    const r = await fetch(this.url + action, { method: "POST", redirect: "manual", body: new URLSearchParams(fields),
      headers: { "X-Ingress-Path": "/api/hassio_ingress/abc", "X-Remote-User-Name": "tester", "Sec-Fetch-Site": "same-origin", ...headers } });
    await r.arrayBuffer();
    return r;
  }
}

export async function startPage(t, { dir, catalog = "http://127.0.0.1:1/", allow = "127.0.0.1", waits, ...data }) {
  dir ??= dataDir(t, data);
  const p = start(t, "switch.mjs", ["serve"], { waits, env: { MCP_DATA: dir, MCP_SWITCH_ALLOW: allow, TEST_CATALOG: catalog } });
  const port = await Promise.race([new Promise((resolve) => { p.once("message", resolve); }), p.done.then(() => assert.fail(p.out))]);
  return new Page(dir, p, port);
}

// ---------- fakes ----------
export async function server(t, handler) {
  const s = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    handler(req, res, body);
  });
  await new Promise((resolve) => { s.listen(0, "127.0.0.1", resolve); });
  cleanUp(t, () => {
    s.closeAllConnections();
    s.close();
  });
  return `http://127.0.0.1:${s.address().port}/`;
}
