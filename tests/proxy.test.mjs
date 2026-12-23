// The automatic setup of the Webhook Proxy through the add-on API of the HA Vibecode Agent (setup-proxy.mjs).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { server, start } from "./helpers.mjs";

const KEY = "agent-key-1";
const TARGET = "http://gateway:3000/private_test";
const SLUG = "81f33d0f_ha_mcp_webhook_proxy";
const ADDRESS = "https://x.ui.nabu.casa/api/webhook/mcp_1";
const STARTED = `[INFO] Starting Webhook Proxy for HA MCP...\n[INFO]   MCP Server URL (remote): ${ADDRESS}\n`;
const DONE = { mcp_server_url: TARGET, enable_oauth: true, oauth_mode: "ha_auth", mcp_port: 9583 };

// The agent with the Webhook Proxy in its store. `fail` maps a call to an answer: { "POST /x/start": [500, {}] }
async function agent(t, { inStore = true, installed = true, options = DONE, state = "started", logs = STARTED, fail = {} } = {}) {
  const a = { inStore, installed, options, state, logs, writes: [] };
  a.url = await server(t, (req, res, body) => {
    const { pathname } = new URL(req.url, "http://x");
    const call = `${req.method} ${pathname.replace("/api/addons", "").replace(SLUG, "proxy")}`;
    const answer = (code, data) => res.writeHead(code, { "Content-Type": "application/json" }).end(typeof data === "string" ? data : JSON.stringify(data));
    if (req.headers.authorization !== `Bearer ${KEY}`) return answer(401, { detail: "invalid key" });
    if (req.method !== "GET") a.writes.push(call);
    if (fail[call]) return answer(...fail[call]);
    const json = body ? JSON.parse(body) : {};
    let data = {};
    if (call === "GET /store") {
      data = { addons: [{ slug: `${SLUG}_dev`, installed: true }, { slug: "ha_mcp", installed: true }, ...(a.inStore ? [{ slug: SLUG, installed: a.installed }] : [])] };
    } else if (call === "POST /repositories/add") a.inStore = json.repository_url === "https://github.com/homeassistant-ai/ha-mcp";
    else if (call === "POST /proxy/install") a.installed = true;
    else if (call === "GET /proxy/info") data = { options: a.options, state: a.state };
    else if (call === "POST /proxy/options") a.options = json.options;
    else if (call === "POST /proxy/start" || call === "POST /proxy/restart") a.state = "started";
    else if (call === "GET /proxy/logs") return answer(200, { success: true, logs: typeof a.logs === "function" ? a.logs() : a.logs });
    else return answer(200, { success: false, message: `unknown ${call}` });
    return answer(200, { success: true, message: "ok", data });
  });
  return a;
}
async function setUp(t, url, env = {}) {
  const p = start(t, "setup-proxy.mjs", [TARGET], { waits: { 10000: 1 }, env: { HA_AGENT_URL: url, HA_AGENT_KEY: KEY, ...env } });
  assert.equal(await p.done, 0);
  assert.ok(!p.out.includes(KEY), "the key is not in the log");
  return p.out;
}

describe("the setup", () => {
  test("installs the proxy, points it here and turns on the sign-in", async (t) => {
    const a = await agent(t, { inStore: false, installed: false, state: "unknown", options: { remote_url: "", mcp_server_url: "", mcp_port: 9583 } });
    const out = await setUp(t, a.url);
    assert.deepEqual(a.writes, ["POST /repositories/add", "POST /proxy/install", "POST /proxy/options", "POST /proxy/start"]);
    assert.deepEqual(a.options, { ...DONE, remote_url: "" });
    assert.match(out, new RegExp(`\\] ${ADDRESS}\n`));
    assert.match(out, /Sign-in: with a Home Assistant account/);
  });

  test("leaves a proxy alone that is already set up", async (t) => {
    const a = await agent(t);
    const out = await setUp(t, `${a.url}/`);
    assert.deepEqual(a.writes, []);
    assert.ok(out.includes("Webhook Proxy already set up") && out.includes(ADDRESS));
  });

  test("changes only the address of the gateway and restarts the proxy", async (t) => {
    const a = await agent(t, { options: { ...DONE, mcp_server_url: "http://old:3000/private_old", debug_logging: true } });
    await setUp(t, a.url);
    assert.deepEqual([a.writes, a.options], [["POST /proxy/options", "POST /proxy/restart"], { ...DONE, debug_logging: true }]);
  });

  test("keeps the user's own choice of the sign-in", async (t) => {
    for (const choice of [{ enable_oauth: false }, { enable_oauth: true, oauth_mode: "legacy" }]) {
      const a = await agent(t, { options: { mcp_server_url: TARGET, ...choice } });
      const out = await setUp(t, a.url);
      assert.deepEqual([a.writes, a.options], [[], { mcp_server_url: TARGET, ...choice }]);
      assert.equal(out.includes("Sign-in: with"), choice.enable_oauth);
    }
  });

  test("starts a stopped proxy without touching its options", async (t) => {
    const a = await agent(t, { state: "stopped" });
    await setUp(t, a.url);
    assert.deepEqual(a.writes, ["POST /proxy/start"]);
  });
});

test("when something fails, nothing more is changed and the log explains the manual way", async (t) => {
  const fresh = { inStore: false, installed: false, state: "unknown", options: {} };
  const no = [200, { success: false, message: "no space left" }];
  for (const [fail, writes, reason] of [
    [{ "GET /store": [500, { detail: "Supervisor away" }] }, [], "GET /store?full_list=true&search=ha_mcp_webhook_proxy: Supervisor away"],
    [{ "GET /store": [502, "<html>"] }, [], "HTTP 502"],
    [{ "POST /repositories/add": no }, ["POST /repositories/add"], "no space left"],
    [{ "POST /repositories/add": [200, { success: true }] }, ["POST /repositories/add"], "the add-on is not in the store"],
    [{ "POST /proxy/install": no }, ["POST /repositories/add", "POST /proxy/install"], "no space left"],
    [{ "GET /proxy/info": [500, {}] }, ["POST /repositories/add", "POST /proxy/install"], "HTTP 500"],
    [{ "POST /proxy/options": [400, { detail: "invalid" }] }, ["POST /repositories/add", "POST /proxy/install", "POST /proxy/options"], "invalid"],
  ]) {
    const a = await agent(t, { ...fresh, fail });
    const out = await setUp(t, a.url);
    assert.deepEqual(a.writes, writes);
    assert.ok(out.includes("Automatic Webhook Proxy setup did not work") && out.includes(reason) && out.includes("Set it up by hand"), out);
  }
  const a = await agent(t);
  assert.match(await setUp(t, a.url, { HA_AGENT_KEY: "" }), /no HA Vibecode Agent configured/);
  assert.match(await setUp(t, a.url, { HA_AGENT_KEY: "wrong" }), /did not work: .*invalid key/);
  assert.match(await setUp(t, "http://127.0.0.1:1"), /did not work: fetch failed/);
  assert.deepEqual(a.writes, []);
});

describe("the address for claude.ai", () => {
  test("comes from the latest start of the proxy, after the hints", async (t) => {
    const begin = "[INFO] Starting Webhook Proxy for HA MCP...\n";
    const old = `${begin}[INFO]   MCP Server URL (remote): https://old.example/api/webhook/mcp_0\n`;
    const steps = [old + begin, `${old}${begin}RESTART HOME ASSISTANT`, `${old}${begin}RESTART HOME ASSISTANT`, `${old}${begin}https://<your-external-url>/`, null, old + STARTED];
    const a = await agent(t, { logs: () => steps.shift() ?? "" });
    const out = await setUp(t, a.url);
    assert.ok(out.includes(ADDRESS) && !out.includes("old.example"));
    assert.equal(out.split("Restart Home Assistant now").length, 2, "said once");
    assert.match(out, /found no Nabu Casa address/);
    assert.deepEqual(steps, []);
  });

  test("the search ends some time", async (t) => {
    const a = await agent(t, { logs: "" });
    const out = await setUp(t, a.url);
    assert.match(out, /has not shown its address yet/);
    assert.deepEqual(a.writes, []);
  });
});
