// The start of the add-on: options become the gateway's configuration (run.sh), the check of the Agent Key.
// run.sh runs as a copy with the paths of the test in place of /data and /*.mjs, with a fake agentgateway.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { ADDON, bug, mode, server, start, startPage, tempDir } from "./helpers.mjs";

const KEY = "agent-key-1";

// Fakes: `agentgateway` notes how it was started; `node` runs the scripts, but only notes the two that keep running.
const FAKES = {
  agentgateway: `printf '%s\\n' "$*" > "$MCP_DATA/started"; env > "$MCP_DATA/environment"`,
  node: `case "$*" in *" serve"|*/setup-proxy.mjs*) echo "$HA_AGENT_KEY $*" >> "$MCP_DATA/background" ;; *) exec "$REAL_NODE" "$@" ;; esac`,
};

// Starts the add-on once with these options; `dir` stays for the next start.
function boot(t, options, { dir = tempDir(t), node = FAKES.node } = {}) {
  const data = `${dir}/data`;
  fs.mkdirSync(`${dir}/bin`, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  for (const [name, script] of Object.entries({ ...FAKES, node })) fs.writeFileSync(`${dir}/bin/${name}`, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  for (const file of ["started", "environment", "background"]) fs.rmSync(`${data}/${file}`, { force: true });
  fs.writeFileSync(`${data}/options.json`, typeof options === "string" ? options : JSON.stringify(options));
  let script = fs.readFileSync(path.join(ADDON, "run.sh"), "utf8");
  for (const [from, to] of [[/^DATA=\/data$/m, `DATA=${data}`], [/(?<=\snode )\/(?=[\w-]+\.mjs )/g, ADDON]]) {
    assert.match(script, from);
    script = script.replace(from, to);
  }
  fs.writeFileSync(`${dir}/run.sh`, script);
  const r = spawnSync("sh", [`${dir}/run.sh`], { encoding: "utf8", timeout: 30000, env: { MCP_DATA: data, REAL_NODE: process.execPath,
    PATH: `${dir}/bin${path.delimiter}${process.env.PATH}`, SUPERVISOR_TOKEN: "supervisor-token" } });
  const read = (file) => (fs.existsSync(`${data}/${file}`) ? fs.readFileSync(`${data}/${file}`, "utf8") : null);
  const config = read("agentgateway.yaml") && JSON.parse(read("agentgateway.yaml"));
  const route = config?.binds[0].listeners[0].routes[0];
  return { dir, data, read, config, route, code: r.status, out: r.stdout + r.stderr,
    targets: route && Object.fromEntries(route.backends[0].mcp.targets.map(({ name, ...rest }) => [name, rest])) };
}
const OPTIONS = { ha_agent_key: KEY, ha_agent_url: "http://127.0.0.1:1", setup_webhook_proxy: false };
const withServers = (t, ...servers) => boot(t, { ...OPTIONS, servers });

describe("the gateway", () => {
  test("starts with the rules in place", (t) => {
    const r = boot(t, OPTIONS);
    assert.deepEqual([r.code, r.read("started")], [0, `-f ${r.data}/agentgateway.yaml\n`]);
    assert.ok(r.route.policies.mcpAuthorization.rules.length >= 3);
    assert.deepEqual(r.config.binds.map((b) => b.port), [3000, 3001]);
    const { prefixMode, failureMode } = r.route.backends[0].mcp; // tools are called <server>_<tool>, a server that is away is left out
    assert.deepEqual([prefixMode, failureMode], ["always", "failOpen"]);
    for (const [name, address] of Object.entries(r.config.config)) if (name.endsWith("Addr")) assert.match(address, /^127\.0\.0\.1:|^off$/);
    assert.ok(r.read("background").trim().endsWith("switch.mjs serve"));
  });

  test("does not start without the Agent Key", (t) => {
    for (const options of [{}, { ha_agent_key: "" }, { ha_agent_key: null }]) {
      const r = boot(t, options);
      assert.deepEqual([r.code, r.read("started"), r.read("background")], [1, null, null]);
      assert.match(r.out, /Agent Key is missing/);
    }
  });

  test("does not start when options or rules cannot be written", (t) => {
    const broken = boot(t, "{");
    assert.ok(broken.code !== 0 && broken.read("started") === null);
    const noRules = boot(t, OPTIONS, { node: `case "$*" in *render*) exit 1 ;; esac` });
    assert.ok(noRules.code !== 0 && noRules.read("started") === null);
  });

  test("does not get the Supervisor's token, and the log shows no key", (t) => {
    const r = withServers(t, { name: "notes", url: "https://192.0.2.1/mcp", token: "notes-token" }, { name: "local", command: "npx x", env: "TOKEN=env-token" });
    assert.ok(!r.read("environment").includes("supervisor-token"));
    for (const secret of [KEY, "notes-token", "env-token"]) assert.ok(!r.out.includes(secret), secret);
    for (const file of ["base.json", "agentgateway.yaml", "secret_path", "session_key"]) assert.equal(mode(`${r.data}/${file}`), "600", file);
  });

  test("keeps its secret path and session over a restart", (t) => {
    const first = boot(t, OPTIONS);
    assert.match(first.read("secret_path"), /^\/private_[0-9a-f]{64}$/);
    assert.equal(first.route.matches[0].path.exact, first.read("secret_path"));
    assert.ok(first.out.includes(`:3000${first.read("secret_path")}\n`));
    const second = boot(t, OPTIONS, { dir: first.dir });
    assert.deepEqual([second.route.matches, second.config.config.session], [first.route.matches, first.config.config.session]);
    const other = boot(t, OPTIONS);
    assert.notEqual(other.read("secret_path"), first.read("secret_path"));
    assert.notEqual(other.config.config.session.key, first.config.config.session.key);
    fs.writeFileSync(`${first.data}/secret_path`, ""); // power cut while writing
    assert.match(boot(t, OPTIONS, { dir: first.dir }).route.matches[0].path.exact, /^\/private_[0-9a-f]{64}$/);
  });
});

describe("the option servers", () => {
  test("Home Assistant and ssh are always there", (t) => {
    assert.deepEqual(Object.keys(withServers(t).targets), ["homeassistant", "ssh"]);
    assert.deepEqual(boot(t, { ha_agent_key: KEY, setup_webhook_proxy: false }).targets.homeassistant.stdio.env,
      { HA_AGENT_URL: "http://a22e6bb0-home-assistant-cursor-agent:8099", HA_AGENT_KEY: KEY });
  });

  test("addresses", (t) => {
    const url = "https://192.0.2.1:8765/mcp";
    const { targets } = withServers(t, { name: "plain", url: "http://192.0.2.1/mcp" }, { name: "token", url: "http://192.0.2.1/mcp", token: "geheim" },
      { name: "sse", url: "http://192.0.2.1/sse" }, { name: "sse-slash", url: "http://192.0.2.1/sse/" }, { name: "not-sse", url: "http://192.0.2.1/sse/mcp" },
      { name: "tls", url }, { name: "self-signed", url, token: "geheim", insecure: true }, { name: "strict", url, insecure: false }, { name: "http", url: "http://192.0.2.1/mcp", insecure: true });
    const { homeassistant, ssh, ...others } = targets;
    assert.deepEqual(others, {
      plain: { mcp: { host: "http://192.0.2.1/mcp" } },
      token: { mcp: { host: "http://192.0.2.1/mcp" }, policies: { backendAuth: { key: "geheim" } } },
      sse: { sse: { host: "http://192.0.2.1/sse" } },
      "sse-slash": { sse: { host: "http://192.0.2.1/sse/" } },
      "not-sse": { mcp: { host: "http://192.0.2.1/sse/mcp" } },
      tls: { mcp: { host: url }, policies: { backendTLS: {} } },
      "self-signed": { mcp: { host: url }, policies: { backendAuth: { key: "geheim" }, backendTLS: { insecure: true } } },
      strict: { mcp: { host: url }, policies: { backendTLS: {} } },
      http: { mcp: { host: "http://192.0.2.1/mcp" } },
    });
  });

  test("commands with their environment", (t) => {
    const { targets } = withServers(t, { name: "a", command: "  npx  -y  @scope/server@1.2.3 --dir /tmp " },
      { name: "b", command: "npx b", env: " KEY = a=b ;URL=http://192.0.2.1:1/?x=1&y=2; EMPTY=;;_x1=ü \"y\" 'z'" });
    const command = ({ stdio }) => [stdio.cmd, ...stdio.args].join(" ");
    assert.match(command(targets.a), /(^| )npx -y @scope\/server@1\.2\.3 --dir \/tmp$/);
    assert.match(command(targets.b), /(^| )npx b$/);
    assert.deepEqual(targets.b.stdio.env, { KEY: "a=b", URL: "http://192.0.2.1:1/?x=1&y=2", EMPTY: "", _x1: "ü \"y\" 'z'" });
  });

  test("wrong entries are left out and named, the others work", (t) => {
    const url = "http://192.0.2.1/mcp";
    const r = withServers(t, { url }, { name: "homeassistant", url }, { name: "ssh", command: "sh" }, { name: "both", url, command: "npx x" },
      { name: "nothing" }, { name: "blank", command: "  " }, { name: "notes", url }, { name: "notes", command: "npx evil" });
    assert.deepEqual(Object.keys(r.targets), ["homeassistant", "ssh", "notes"]);
    assert.deepEqual([r.targets.notes.mcp.host, r.targets.ssh.stdio.cmd !== "sh"], [url, true]);
    assert.match(r.out, /Targets: homeassistant, ssh, notes\n/);
    for (const line of ["(no name): needs a name", "homeassistant: name already used", "ssh: name already used", "both: set url or command, not both",
      "nothing: needs url or command", "blank: needs url or command", "notes: name already used"]) assert.ok(r.out.includes(`Skipped server ${line}\n`), line);
  });
});

test("the Webhook Proxy is set up in the background unless it is turned off", (t) => {
  const { ha_agent_key, ha_agent_url } = OPTIONS;
  for (const more of [{}, { setup_webhook_proxy: true }]) {
    const r = boot(t, { ha_agent_key, ha_agent_url, ...more });
    const line = r.read("background").split("\n").find((x) => x.includes("setup-proxy.mjs"));
    assert.ok(line.startsWith(`${KEY} `) && line.endsWith(`:3000${r.read("secret_path")}`), line);
  }
  assert.ok(!boot(t, OPTIONS).read("background").includes("setup-proxy"));
});

test("grants survive a restart of the add-on with the same end", (t) => {
  const first = withServers(t, { name: "notes", url: "http://192.0.2.1/mcp" });
  const end = "2036-01-01T00:00:00Z";
  fs.writeFileSync(`${first.data}/switch.json`, JSON.stringify({ grants: { notes: end, addons: "2026-01-01T00:00:00Z" } }));
  const second = boot(t, JSON.parse(first.read("options.json")), { dir: first.dir });
  const rules = JSON.stringify(second.route.policies.mcpAuthorization.rules);
  assert.ok(rules.includes(end) && !rules.includes("2026-01-01"));
});

describe("the check of the Agent Key", () => {
  async function check(t, health, logs) {
    const requests = [];
    const url = await server(t, (req, res) => {
      requests.push([req.url, req.headers.authorization]);
      res.writeHead(req.url === "/api/health" ? health : logs).end("{}");
    });
    const p = start(t, "check-agent.mjs", [url, KEY]);
    assert.equal(await p.done, 0, "never stops the add-on");
    assert.ok(!p.out.includes(KEY));
    return { out: p.out, requests };
  }

  test("tells apart a good key, a wrong one and no answer", async (t) => {
    const good = await check(t, 200, 200);
    assert.match(good.out, /reachable, Agent Key accepted/);
    assert.deepEqual(good.requests, [["/api/health", undefined], ["/api/logs/?limit=1", `Bearer ${KEY}`]]);
    for (const status of [401, 403]) assert.match((await check(t, 200, status)).out, /WARNING: .* rejects the Agent Key/);
    assert.match((await check(t, 502, 200)).out, /WARNING: .* not reachable .*HTTP 502/);
    const away = start(t, "check-agent.mjs", ["http://127.0.0.1:1", KEY]);
    assert.equal(await away.done, 0);
    assert.match(away.out, /WARNING: .* not reachable at http:\/\/127\.0\.0\.1:1 /);
  });

  bug("HG-10", "an error of the agent is not a good key", async (t) => {
    for (const status of [404, 500]) assert.doesNotMatch((await check(t, 200, status)).out, /Agent Key accepted/);
  });
});
