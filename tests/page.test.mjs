// The page "MCP Freigaben" and the service behind it: grants, their end, SSH certificates, tool catalog.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, test } from "node:test";
import { setupCommand } from "../mcp_gateway/switch.mjs";
import { allowed, base, bug, dataDir, inMinutes, mode, server, start, startPage, until } from "./helpers.mjs";

const TOOLS = {
  notes: [{ name: "list_notes", desc: "Lists notes" }, { name: "write_note", desc: "Writes a note", destructive: true }],
  music: [{ name: "get_song" }, { name: "play" }],
};
const SERVERS = ["notes", "music"];
const HOST = { name: "pve", address: "192.0.2.10", port: 22 };
const ends = (time, minutes) => assert.ok(Math.abs(new Date(time) - Date.now() - minutes * 60000) < 5000, `${time} is not in ${minutes} min`);
const key = (page, host = "pve") => `${page.dir}/ssh/grants/${host}/key`;

describe("who may use the page", () => {
  test("only Home Assistant's own proxy gets in", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS, allow: "" });
    const get = await fetch(page.url);
    assert.equal(get.status, 403);
    assert.ok(!(await get.text()).includes("notes"));
    for (const [action, fields] of [["grant", { kind: "addons", minutes: 30 }], ["mode", { name: "notes", mode: "frei" }]]) {
      assert.equal((await page.post(action, fields)).status, 403);
    }
    assert.ok(!page.allowed("homeassistant:ha_stop_addon") && !page.allowed("notes:write_note"));
    assert.ok(!fs.existsSync(`${page.dir}/switch.json`));
  });

  test("a form on a foreign website and a plain link change nothing", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS });
    assert.equal((await page.post("grant", { kind: "addons", minutes: 30 }, { "Sec-Fetch-Site": "cross-site" })).status, 405);
    assert.equal((await fetch(`${page.url}grant?kind=addons&minutes=30`)).status, 200);
    for (const method of ["PUT", "DELETE"]) assert.equal((await fetch(`${page.url}grant`, { method, body: "kind=addons&minutes=30" })).status, 405);
    assert.ok(!page.allowed("homeassistant:ha_stop_addon"));
    assert.equal(page.audit, "");
  });
});

describe("a grant for a server", () => {
  test("opens writing for the chosen time and is recorded", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS });
    assert.ok(!page.allowed("notes:write_note"));
    for (const minutes of [30, 120, 480]) {
      const r = await page.post("grant", { kind: "server", name: "notes", minutes }, { "X-Remote-User-Display-Name": "Dana" });
      assert.deepEqual([r.status, r.headers.get("location")], [303, "/api/hassio_ingress/abc/"]);
      ends(page.state.grants.notes, minutes);
      assert.ok(page.allowed("notes:write_note"));
      assert.ok(page.allowed("notes:write_note", { at: new Date(Date.now() + (minutes - 1) * 60000) }));
      assert.ok(!page.allowed("notes:write_note", { at: new Date(Date.now() + (minutes + 1) * 60000) }));
    }
    assert.ok(!page.allowed("music:play") && !page.allowed("homeassistant:ha_stop_addon"));
    assert.match(page.audit, /^\S+Z Dana: notes schreiben für 30 min\n\S+Z Dana: notes schreiben für 2 h\n\S+Z Dana: notes schreiben für 8 h\n$/);
    assert.match(await page.html(), /<b>notes<\/b><\/td><td><b class="on">schreiben bis/);
  });

  test("„Beenden“ closes it at once, others stay open", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS });
    for (const name of SERVERS) await page.post("grant", { kind: "server", name, minutes: 30 });
    await page.post("grant", { kind: "addons", name: "addons", minutes: 120 });
    ends(page.state.grants.addons, 120);
    await page.post("end", { kind: "server", name: "notes" });
    assert.ok(!page.allowed("notes:write_note"));
    assert.ok(page.allowed("notes:list_notes") && page.allowed("music:play") && page.allowed("homeassistant:ha_stop_addon"));
    await page.post("end", { kind: "addons", name: "addons" });
    assert.ok(!page.allowed("homeassistant:ha_stop_addon") && page.allowed("music:play"));
    assert.match(page.audit, /notes beendet, wieder nur lesen\n.*Add-ons \(Home Assistant\) beendet/);
  });

  test("„immer frei“ and back to reading, both end a running grant", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS, state: { grants: { notes: inMinutes(30) } } });
    await page.post("mode", { name: "notes", mode: "frei" });
    assert.ok(page.allowed("notes:write_note", { at: new Date("2036-01-01") }));
    await page.post("mode", { name: "notes", mode: "lesen" });
    assert.ok(!page.allowed("notes:write_note") && page.allowed("notes:list_notes"));
    assert.match(page.audit, /notes: immer frei\n.*notes: nur lesen/);
  });

  test("tools can be set by hand and back to automatic", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS });
    await page.post("class", { target: "notes", tool: "write_note", cls: "lesen" });
    await page.post("class", { target: "notes", tool: "list_notes", cls: "gesperrt" });
    assert.ok(page.allowed("notes:write_note") && !page.allowed("notes:list_notes"));
    assert.match(await page.html(), /2 Tools, 1 lesen, 0 schreiben, 1 gesperrt/);
    await page.post("grant", { kind: "server", name: "notes", minutes: 30 });
    assert.ok(!page.allowed("notes:list_notes"));
    await page.post("class", { target: "notes", tool: "write_note", cls: "auto" });
    await page.post("class", { target: "notes", tool: "list_notes", cls: "auto" });
    await page.post("end", { kind: "server", name: "notes" });
    assert.ok(!page.allowed("notes:write_note") && page.allowed("notes:list_notes"));
  });
});

// The page does not report refused input, so a button that no longer fits the service would go unnoticed.
test("the buttons of the page do what they say", async (t) => {
  const page = await startPage(t, { servers: SERVERS, tools: TOOLS, state: { hosts: [HOST] } });
  const press = async (row, label) => {
    const [part] = (await page.html()).split(/<tr>|<details>|<h2>/).filter((x) => x.includes(`<b>${row}</b>`) && x.includes(label));
    const form = part.match(/<form.*?<\/form>/gs).find((x) => x.includes(label));
    const attributes = (tag) => Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map((m) => m.slice(1)));
    const fields = [...form.matchAll(/<input type="hidden"[^>]*>|<button[^>]*>(?=[^<]*)/g)].map(([tag], i) => ({ tag, i }))
      .filter(({ tag }) => tag.startsWith("<input") || form.includes(`${tag}${label}<`)).map(({ tag }) => attributes(tag)).filter((a) => a.name);
    await page.post(attributes(form).action, Object.fromEntries(fields.map((a) => [a.name, a.value])));
  };
  for (const [row, call] of [["notes", "notes:write_note"], ["Add-ons (Home Assistant)", "homeassistant:ha_stop_addon"], ["Root-SSH pve", "ssh:exec"]]) {
    assert.ok(!page.allowed(call), row);
    for (const [label, minutes] of [["30 min", 30], ["2 h", 120], ["8 h", 480]]) {
      await press(row, label);
      assert.ok(page.allowed(call, { at: new Date(inMinutes(minutes - 1)) }) && !page.allowed(call, { at: new Date(inMinutes(minutes + 1)) }), `${row}: ${label}`);
    }
    await press(row, "Beenden");
    assert.ok(!page.allowed(call), row);
  }
  await press("notes", "immer frei");
  assert.ok(page.allowed("notes:write_note", { at: new Date("2036-01-01") }));
  await press("notes", "auf lesen stellen");
  assert.ok(!page.allowed("notes:write_note"));
  await press("pve", "Host entfernen");
  assert.deepEqual(page.state.hosts, []);
});

test("wrong input changes nothing", async (t) => {
  const page = await startPage(t, { servers: SERVERS, tools: TOOLS, state: { hosts: [HOST], classes: { notes: { write_note: "gesperrt" } } } });
  const before = [page.state, page.rules];
  const host = { name: "new", address: "192.0.2.11", port: "22" };
  for (const [action, fields] of [
    ...["", "0", "29", "31", "-30", "100000", "NaN", "1e9"].map((minutes) => ["grant", { kind: "server", name: "notes", minutes }]),
    ["grant", { kind: "server", name: "notes" }],
    ["grant", { kind: "server", name: "other", minutes: 30 }],
    ["grant", { kind: "server", name: "homeassistant", minutes: 30 }],
    ["grant", { kind: "server", name: "ssh", minutes: 30 }],
    ["grant", { kind: "ssh", name: "other", minutes: 30 }],
    ["grant", { kind: "ssh", name: "../pve", minutes: 30 }],
    ["grant", { kind: "all", name: "notes", minutes: 30 }],
    ["mode", { name: "other", mode: "frei" }],
    ["mode", { name: "homeassistant", mode: "lesen" }],
    ["mode", { name: "notes", mode: "offen" }],
    ["class", { target: "notes", tool: "write_note", cls: "frei" }],
    ["class", { target: "other", tool: "write_note", cls: "lesen" }],
    ["class", { target: "notes", tool: "a b", cls: "lesen" }],
    ["class", { target: "notes", tool: "", cls: "lesen" }],
    ...["", "PVE", "-pve", "a b", "../x", "pve", "x".repeat(32)].map((name) => ["host-add", { ...host, name }]),
    ...["", "root@192.0.2.11", "a b", "192.0.2.11;id", "$(id)", "x".repeat(254)].map((address) => ["host-add", { ...host, address }]),
    ...["", "0", "-1", "65536", "ssh"].map((port) => ["host-add", { ...host, port }]),
    ["host-del", { name: "other" }],
    ["hostkey", { name: "../pve" }],
    ["unknown", {}],
    ["", {}],
  ]) {
    assert.equal((await page.post(action, fields)).status, 303);
    assert.deepEqual([page.state, page.rules], before, `${action} ${JSON.stringify(fields)}`);
  }
  await assert.rejects(page.post("mode", { name: "notes", mode: "frei", more: "x".repeat(20000) }));
  assert.deepEqual([page.state, page.rules], before);
  assert.deepEqual([page.audit, fs.readdirSync(`${page.dir}/ssh/grants`)], ["", []]);
});

describe("root SSH", () => {
  const certificate = (page, host) => execFileSync("ssh-keygen", ["-L", "-f", `${key(page, host)}-cert.pub`], { encoding: "utf8", env: { ...process.env, TZ: "UTC" } });
  const fingerprint = (file) => execFileSync("ssh-keygen", ["-l", "-f", file], { encoding: "utf8" }).split(" ")[1];

  test("each grant gets a new key and a certificate for this host until its end", async (t) => {
    const page = await startPage(t, { state: { hosts: [HOST, { ...HOST, name: "nas" }] } });
    assert.ok(!page.allowed("ssh:exec"));
    const keys = new Set();
    for (const minutes of [30, 480]) {
      await page.post("grant", { kind: "ssh", name: "pve", minutes });
      ends(page.state.ssh.pve, minutes);
      const cert = certificate(page);
      const [, from, to] = cert.match(/Valid: from (\S+) to (\S+)/);
      ends(`${from}Z`, -1);
      ends(`${to}Z`, minutes);
      assert.match(cert, /user certificate/);
      assert.match(cert, /Principals:\s+mcp-pve\s+Critical Options: \(none\)\s+Extensions: \(none\)/);
      assert.ok(cert.includes(fingerprint(`${page.dir}/ssh/ca.pub`)), "signed by the add-on's own authority");
      assert.deepEqual([mode(key(page)), mode(`${page.dir}/ssh/ca`), mode(`${page.dir}/ssh/grants/pve`)], ["600", "600", "700"]);
      keys.add(fs.readFileSync(key(page), "utf8"));
    }
    assert.equal(keys.size, 2);
    assert.ok(page.allowed("ssh:exec"));
    assert.ok(!fs.existsSync(key(page, "nas")));
    assert.match(page.audit, /tester: Root-SSH pve für 30 min, neues Zertifikat/);
  });

  test("„Beenden“ deletes the key of this host only", async (t) => {
    const page = await startPage(t, { state: { hosts: [HOST, { ...HOST, name: "nas" }] } });
    for (const name of ["pve", "nas"]) await page.post("grant", { kind: "ssh", name, minutes: 30 });
    await page.post("end", { kind: "ssh", name: "pve" });
    assert.deepEqual(fs.readdirSync(`${page.dir}/ssh/grants`), ["nas"]);
    assert.ok(page.allowed("ssh:exec"), "nas is still granted");
    await page.post("end", { kind: "ssh", name: "nas" });
    assert.ok(!page.allowed("ssh:exec"));
    assert.deepEqual(page.state.ssh, {});
  });

  test("hosts are added, shown with their setup command and removed with everything that belongs to them", async (t) => {
    const page = await startPage(t, { state: { hosts: [{ ...HOST, name: "nas" }] } });
    await page.post("host-add", { name: "pve", address: "2001:db8::10", port: "2222" });
    assert.deepEqual(page.state.hosts[1], { name: "pve", address: "2001:db8::10", port: 2222 });
    const html = (await page.html()).replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c));
    const command = setupCommand(fs.readFileSync(`${page.dir}/ssh/ca.pub`, "utf8").trim(), "pve");
    assert.ok(html.includes(`<pre>${command}</pre>`));
    assert.match(command, /'mcp-pve' > \/etc\/ssh\/mcp-gateway\/principals-root/);

    const line = fs.readFileSync(`${page.dir}/ssh/ca.pub`, "utf8").split(" ").slice(0, 2).join(" ");
    const known = `${page.dir}/ssh/known_hosts`;
    fs.writeFileSync(known, `nas ${line}\npve ${line}\n`);
    await page.post("hostkey", { name: "nas" });
    assert.equal(fs.readFileSync(known, "utf8"), `pve ${line}\n`);
    await page.post("grant", { kind: "ssh", name: "pve", minutes: 30 });
    await page.post("host-del", { name: "pve" });
    assert.deepEqual([page.state.hosts.map((h) => h.name), page.state.ssh], [["nas"], {}]);
    assert.ok(!page.allowed("ssh:exec") && !fs.existsSync(key(page)));
    assert.equal(fs.readFileSync(known, "utf8"), "");
  });

  test("the certificate authority survives a restart, and a lost one is replaced", async (t) => {
    const first = await startPage(t, { state: { hosts: [HOST] } });
    const ca = fs.readFileSync(`${first.dir}/ssh/ca.pub`, "utf8");
    const second = await startPage(t, { dir: first.dir });
    await second.html();
    assert.equal(fs.readFileSync(`${first.dir}/ssh/ca.pub`, "utf8"), ca);
    fs.rmSync(`${first.dir}/ssh`, { recursive: true }); // not part of a Home Assistant backup
    const restored = await startPage(t, { dir: first.dir });
    await restored.post("grant", { kind: "ssh", name: "pve", minutes: 30 });
    assert.notEqual(fs.readFileSync(`${first.dir}/ssh/ca.pub`, "utf8"), ca);
    assert.match(certificate(restored), /mcp-pve/);
  });
});

describe("the end of a grant", () => {
  const OVER = "2026-01-01T00:00:00Z";
  const state = (end) => ({ hosts: [HOST], grants: { notes: end, music: inMinutes(30) }, ssh: { pve: end } });
  const timePasses = (page) => fs.writeFileSync(`${page.dir}/switch.json`, JSON.stringify(state(OVER)));
  const oldKey = (dir) => {
    fs.mkdirSync(`${dir}/ssh/grants/pve`, { recursive: true });
    fs.writeFileSync(`${dir}/ssh/grants/pve/key`, "old");
  };
  const checkEnded = (page) => {
    assert.deepEqual([Object.keys(page.state.grants), page.state.ssh], [["music"], {}]);
    assert.ok(!fs.existsSync(key(page)));
    assert.ok(!page.allowed("notes:write_note") && !page.allowed("ssh:exec") && page.allowed("music:play"));
    assert.match(page.audit, /Ablauf: notes wieder nur lesen\n.*Ablauf: Root-SSH pve beendet, Zertifikat gelöscht\n$/);
  };

  test("removes the key and cleans up while the service runs", async (t) => {
    const dir = dataDir(t, { servers: SERVERS, tools: TOOLS, state: state(inMinutes(30)) });
    oldKey(dir);
    const page = await startPage(t, { dir, waits: { 15000: 50 } });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    assert.ok(fs.existsSync(key(page)) && page.allowed("ssh:exec") && page.allowed("notes:write_note"));
    timePasses(page);
    await until(() => page.audit.includes("Zertifikat gelöscht") && !page.state.ssh.pve && !page.allowed("ssh:exec"), "the end of the grants");
    checkEnded(page);
  });

  test("is made up for at the next start", async (t) => {
    const dir = dataDir(t, { servers: SERVERS, tools: TOOLS, state: state(OVER) });
    oldKey(dir);
    checkEnded(await startPage(t, { dir }));
  });

  test("is not moved by a restart", async (t) => {
    const end = inMinutes(30);
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS, state: { grants: { notes: end } } });
    assert.ok(page.allowed("notes:write_note", { at: new Date(new Date(end) - 1) }));
    assert.ok(!page.allowed("notes:write_note", { at: new Date(end) }));
  });

  bug("HG-6", "the service keeps running when it cannot write its log", async (t) => {
    const dir = dataDir(t, { servers: SERVERS, state: state(inMinutes(30)) });
    fs.mkdirSync(`${dir}/audit.log`); // stands for a full disk
    const page = await startPage(t, { dir, waits: { 15000: 50 } });
    await page.html();
    timePasses(page);
    await Promise.race([page.process.done, new Promise((resolve) => { setTimeout(resolve, 2000); })]);
    await page.html();
  });
});

describe("the page", () => {
  test("shows text from servers and users as text", async (t) => {
    const evil = `<img src=x onerror=alert(1)>"'&`;
    const page = await startPage(t, { servers: ["notes"], tools: { notes: [{ name: evil, desc: evil, ro: true }] } });
    await page.post("mode", { name: "notes", mode: "lesen" }, { "X-Remote-User-Display-Name": evil });
    const html = await page.html();
    assert.ok(page.audit.includes(evil));
    assert.ok(!html.includes("<img") && html.includes("&#60;img src=x onerror=alert(1)&#62;&#34;&#39;&#38;"));
  });

  test("keeps the log short and shows the latest entries", async (t) => {
    const dir = dataDir(t, { servers: ["notes"] });
    fs.writeFileSync(`${dir}/audit.log`, Array.from({ length: 700 }, (_, i) => `2026-01-01T00:00:00Z x: entry ${i}.\n`).join(""));
    const page = await startPage(t, { dir });
    await page.post("mode", { name: "notes", mode: "lesen" });
    assert.ok(page.audit.split("\n").length <= 500);
    assert.match(page.audit, /entry 699\.\n\S+ tester: notes: nur lesen\n$/);
    const html = await page.html();
    assert.ok(html.indexOf("notes: nur lesen") < html.indexOf("entry 699.") && !html.includes("entry 600."));
  });

  test("starts with reading only when its files are damaged", async (t) => {
    const dir = dataDir(t, { servers: SERVERS });
    fs.writeFileSync(`${dir}/switch.json`, '{"modes": {"notes": "frei"');
    fs.writeFileSync(`${dir}/catalog.json`, "");
    const page = await startPage(t, { dir });
    await page.html();
    assert.ok(!page.allowed("notes:write_note") && !page.allowed("ssh:exec") && page.allowed("ssh:hosts"));
    await page.post("grant", { kind: "server", name: "notes", minutes: 30 });
    assert.ok(page.allowed("notes:write_note"));
  });
});

describe("the gateway's configuration", () => {
  test("keeps the base, is private and only written when something changes", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS, waits: { 15000: 50 } });
    const { policies, ...route } = page.config.binds[0].listeners[0].routes[0];
    assert.deepEqual([route, page.config.config], [base(SERVERS).binds[0].listeners[0].routes[0], base(SERVERS).config]);
    assert.deepEqual(Object.keys(policies), ["mcpAuthorization"]);
    const inode = () => fs.statSync(`${page.dir}/agentgateway.yaml`).ino;
    const before = inode();
    await new Promise((resolve) => { setTimeout(resolve, 300); }); // several rounds; the gateway reloads on every write
    assert.equal(inode(), before);
    await page.post("grant", { kind: "server", name: "notes", minutes: 30 });
    assert.notEqual(inode(), before);
    for (const file of ["agentgateway.yaml", "switch.json"]) assert.equal(mode(`${page.dir}/${file}`), "600", file);
  });

  test("the listener for the catalog shows tools but runs none", async (t) => {
    const page = await startPage(t, { servers: SERVERS, tools: TOOLS, state: { modes: { notes: "frei" } } });
    const [route] = page.config.binds[1].listeners[0].routes;
    const { rules } = route.policies.mcpAuthorization;
    assert.ok(allowed(rules, null, { method: "tools/list" }));
    for (const call of ["notes:list_notes", "homeassistant:ha_get_entity_state", "ssh:hosts"]) assert.ok(!allowed(rules, call), call);
    assert.deepEqual([page.config.binds.length, route.backends], [2, base(SERVERS).binds[0].listeners[0].routes[0].backends]);
  });
});

describe("the tool catalog", () => {
  const LIST = [
    { name: "homeassistant_ha_call_service" }, { name: "ssh_exec" },
    { name: "notes_write_note", description: "Writes a note\nmore" }, { name: "notes_list_notes" },
    { name: "notes_peek", annotations: { readOnlyHint: true } }, { name: "notes_get_and_forget", annotations: { readOnlyHint: false, destructiveHint: true } },
    { name: "notes-2_get_page" }, { name: "music_get_song" },
  ];

  // The gateway's listener for the catalog: MCP over HTTP, tools/list in pages, as JSON or as event stream
  async function gateway(t, { sse = false } = {}) {
    const gw = { tools: LIST, up: true };
    gw.url = await server(t, (req, res, body) => {
      if (!gw.up) return res.writeHead(503).end();
      if (req.method !== "POST") return res.writeHead(200).end();
      const { id, method, params } = JSON.parse(body);
      if (method !== "initialize" && req.headers["mcp-session-id"] !== "s1") return res.writeHead(404).end();
      res.setHeader("Mcp-Session-Id", "s1");
      if (id === undefined) return res.writeHead(202).end();
      const from = Number(params.cursor || 0);
      const result = method === "tools/list" ? { tools: gw.tools.slice(from, from + 3), ...(from + 3 < gw.tools.length && { nextCursor: String(from + 3) }) } : {};
      const answer = JSON.stringify({ jsonrpc: "2.0", id, result });
      res.setHeader("Content-Type", sse ? "text/event-stream" : "application/json");
      const note = 'data: {"jsonrpc":"2.0","method":"notifications/message"}\n\n';
      return res.end(sse ? `${note}event: message\ndata: ${answer}\n\n${note}` : answer);
    });
    return gw;
  }
  const known = (page) => (fs.existsSync(`${page.dir}/catalog.json`) ? JSON.parse(fs.readFileSync(`${page.dir}/catalog.json`)).tools : {});
  const servers = ["notes", "notes-2", "music"];

  for (const sse of [false, true]) {
    test(`is read page by page and sorted by server (${sse ? "event stream" : "JSON"})`, async (t) => {
      const gw = await gateway(t, { sse });
      const page = await startPage(t, { servers, catalog: gw.url });
      await until(() => page.allowed("notes:list_notes"), "the catalog");
      assert.deepEqual(Object.fromEntries(Object.entries(known(page)).map(([k, v]) => [k, v.map((x) => x.name)])),
        { notes: ["get_and_forget", "list_notes", "peek", "write_note"], "notes-2": ["get_page"], music: ["get_song"] });
      assert.deepEqual(known(page).notes[3], { name: "write_note", desc: "Writes a note", ro: null, destructive: false });
      for (const call of ["notes:peek", "notes-2:get_page", "music:get_song"]) assert.ok(page.allowed(call), call);
      for (const call of ["notes:write_note", "notes:get_and_forget", "notes:get_page"]) assert.ok(!page.allowed(call), call);
      assert.match(await page.html(), /get_and_forget<\/code> <small class="warn">zerstörend/);
    });
  }

  test("is read as soon as the gateway answers, the page works before", async (t) => {
    const gw = await gateway(t);
    gw.up = false;
    const page = await startPage(t, { servers, catalog: gw.url, waits: { 10000: 50 } });
    assert.match(await page.html(), /Noch keine Tools bekannt/);
    assert.ok(!page.allowed("notes:list_notes"));
    gw.up = true;
    await until(() => page.allowed("notes:list_notes"), "the catalog");
  });

  test("follows changes, and stays as it was while the gateway does not answer", async (t) => {
    const gw = await gateway(t);
    const page = await startPage(t, { servers, catalog: gw.url, waits: { 3600000: 50 } });
    await until(() => page.allowed("notes:list_notes"), "the catalog");
    gw.up = false;
    await until(() => page.process.out.includes("tool catalog not readable"), "a failed round");
    assert.ok(page.allowed("notes:list_notes"));
    gw.tools = [...LIST.filter((x) => x.name !== "notes_peek"), { name: "notes_get_tag" }];
    gw.up = true;
    await until(() => page.allowed("notes:get_tag"), "the new tool");
    assert.ok(!page.allowed("notes:peek"));
  });

  test("is read again on request", async (t) => {
    const gw = await gateway(t);
    const page = await startPage(t, { servers, catalog: gw.url });
    await until(() => page.allowed("notes:list_notes"), "the catalog");
    gw.tools = [{ name: "notes_get_tag" }];
    assert.equal((await page.post("catalog")).status, 303);
    await until(() => page.allowed("notes:get_tag"), "the new catalog");
  });

  // DOCS.md: a server that is offline is skipped, the other tools keep working
  bug("HG-3", "a server that is away for a moment may still read afterwards", async (t) => {
    const gw = await gateway(t);
    const page = await startPage(t, { servers, catalog: gw.url });
    await until(() => page.allowed("notes:list_notes"), "the catalog");
    gw.tools = LIST.filter((x) => !x.name.startsWith("notes_")); // agentgateway leaves out what does not answer
    await page.post("catalog");
    await until(() => page.process.out.split("tool catalog read").length > 2, "the new catalog");
    await page.html(); // answered after the new rules are written
    assert.ok(page.allowed("notes:list_notes"));
  });
});
