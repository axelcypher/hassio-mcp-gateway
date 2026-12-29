// Grants for the MCP Gateway: by default Claude may only read, except in Home Assistant itself. Write tools of a server, the add-on tools of
// Home Assistant and root SSH on a Proxmox host are opened for 30 min, 2 h or 8 h on the page "MCP Freigaben"
// (Ingress, Home Assistant login). Claude cannot reach that page.
//
//   node /switch.mjs render   writes /data/agentgateway.yaml from /data/base.json plus the rules (once, at start)
//   node /switch.mjs serve    page on port 8099, tool catalog, expiry of grants, SSH certificates
//
// The end of a grant is part of the gateway rule, so the gateway blocks on time even if this process stops.
// Grants and settings live in /data/switch.json, not in the add-on options, so Claude cannot change them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const DATA = process.env.MCP_DATA || "/data";
const BASE = `${DATA}/base.json`;
const CONFIG = `${DATA}/agentgateway.yaml`;
const STATE = `${DATA}/switch.json`;
const CATALOG = `${DATA}/catalog.json`;
const AUDIT = `${DATA}/audit.log`;
const SSH = `${DATA}/ssh`;
const CATALOG_PORT = 3001;
const PAGE_PORT = 8099;
const DURATIONS = [30, 120, 480];
const DEFAULT_DURATION = 120;
// add-on tools of the HA Vibecode Agent: with them Claude could rewrite or stop this gateway, install any other
// add-on or read the passwords in the options of an add-on
const ADDON_TOOLS = ["ha_set_addon_options", "ha_stop_addon", "ha_restart_addon", "ha_uninstall_addon", "ha_update_addon",
  "ha_install_addon", "ha_start_addon", "ha_add_repository", "ha_get_addon_options", "ha_addon_info"];
const FIXED = ["homeassistant", "ssh"];
// only the Supervisor's Ingress proxy may call the page; the smoke test sets another address
const ALLOWED = new Set(["172.30.32.2", ...(process.env.MCP_SWITCH_ALLOW || "").split(",").filter(Boolean)]);
const WRITE_WORDS = /(^|[_-])(add|apply|clear|create|delete|disable|edit|enable|exec|execute|fire|import|insert|install|kill|modify|move|patch|purge|put|remove|rename|replace|reset|restart|restore|run|send|set|start|stop|trigger|uninstall|update|upload|upsert|write)([_-]|$)/;
const READ_PATTERNS = [
  /^(get|list|find|search|read|show|describe|query|check|test|compare|discover|count|lookup|whoami|docs|preview|analyze)(_|$)/,
  /_(get|list|info|status|stats|statistics|summary|health|log|logs|top|history|index|details|usage|version|config|settings|time|ip|ip_addresses)$/,
];

const log = (m) => console.log(`[mcp-gateway] ${m}`);
const iso = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
const live = (until, now = new Date()) => Boolean(until) && new Date(until) > now;
const q = JSON.stringify;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function writeAtomic(file, text, mode = 0o600) {
  try {
    if (fs.readFileSync(file, "utf8") === text) return false;
  } catch {
    // new file
  }
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
  return true;
}

function loadState() {
  const s = readJson(STATE, {});
  return { modes: {}, grants: {}, ssh: {}, classes: {}, hosts: [], ...s };
}
const saveState = (s) => writeAtomic(STATE, JSON.stringify(s, null, 2));
const loadCatalog = () => readJson(CATALOG, { at: null, tools: {} });

function base() {
  return readJson(BASE, null);
}
function route(config) {
  return config.binds[0].listeners[0].routes[0];
}
// servers from the option "servers" (the targets of the gateway without homeassistant and ssh)
function servers(config = base()) {
  return route(config).backends[0].mcp.targets.map((t) => t.name).filter((n) => !FIXED.includes(n));
}

export function autoClass(tool) {
  if (tool.ro === true) return ["lesen", "Markierung readOnlyHint"];
  if (tool.ro === false) return ["schreiben", "Markierung readOnlyHint"];
  if (tool.destructive) return ["schreiben", "Markierung destructiveHint"];
  if (WRITE_WORDS.test(tool.name)) return ["schreiben", "Name"];
  if (READ_PATTERNS.some((r) => r.test(tool.name))) return ["lesen", "Name"];
  return ["schreiben", "unbekannt, gilt als schreiben"];
}

// mcpAuthorization rules of the gateway route: allow rules only (OR), anything else is refused
// ("unknown resource"). tools/list always shows every tool, so a grant works without a new chat.
export function rules(state, catalog, names, now = new Date()) {
  const ends = (until) => `timestamp(request.startTime) < timestamp(${q(iso(until))})`;
  const r = [{ allow: 'mcp.methodName == "tools/list"' }];
  r.push({ allow: `mcp.tool.target == "homeassistant" && !(mcp.tool.name in ${q(ADDON_TOOLS)})` });
  if (live(state.grants.addons, now)) {
    r.push({ allow: `mcp.tool.target == "homeassistant" && mcp.tool.name in ${q(ADDON_TOOLS)} && ${ends(state.grants.addons)}` });
  }
  r.push({ allow: 'mcp.tool.target == "ssh" && mcp.tool.name == "hosts"' });
  const sshEnds = Object.values(state.ssh).filter((u) => live(u, now)).sort().pop();
  if (sshEnds) r.push({ allow: `mcp.tool.target == "ssh" && mcp.tool.name == "exec" && ${ends(sshEnds)}` });
  for (const name of names) {
    const overrides = state.classes[name] || {};
    const cls = new Map((catalog.tools[name] || []).map((t) => [t.name, autoClass(t)[0]]));
    for (const [tool, c] of Object.entries(overrides)) cls.set(tool, c);
    const read = [...cls].filter(([, c]) => c === "lesen").map(([t]) => t).sort();
    const blocked = [...cls].filter(([, c]) => c === "gesperrt").map(([t]) => t).sort();
    const not = blocked.length ? ` && !(mcp.tool.name in ${q(blocked)})` : "";
    if (state.modes[name] === "frei") {
      r.push({ allow: `mcp.tool.target == ${q(name)}${not}` });
      continue;
    }
    if (read.length) r.push({ allow: `mcp.tool.target == ${q(name)} && mcp.tool.name in ${q(read)}` });
    if (live(state.grants[name], now)) {
      r.push({ allow: `mcp.tool.target == ${q(name)}${not} && ${ends(state.grants[name])}` });
    }
  }
  return r;
}

// gateway config: base plus rules, and a second listener (tools/list only) for the tool catalog
function render() {
  const config = base();
  if (!config) throw new Error(`${BASE} missing`);
  const backends = JSON.parse(q(route(config).backends));
  route(config).policies = { mcpAuthorization: { rules: rules(loadState(), loadCatalog(), servers(config)) } };
  config.binds.push({
    port: CATALOG_PORT,
    listeners: [{ routes: [{ name: "catalog", matches: [{ path: { exact: "/mcp" } }],
      policies: { mcpAuthorization: { rules: [{ allow: 'mcp.methodName == "tools/list"' }] } }, backends }] }],
  });
  return writeAtomic(CONFIG, JSON.stringify(config, null, 2));
}

// ---------- tool catalog over the catalog listener ----------
async function rpc(url, sid, body) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (sid) headers["Mcp-Session-Id"] = sid;
  const res = await fetch(url, { method: "POST", headers, body: q(body), signal: AbortSignal.timeout(180000) });
  const text = await res.text();
  const session = res.headers.get("mcp-session-id") || sid;
  if (body.id === undefined) return { sid: session };
  let msg;
  if ((res.headers.get("content-type") || "").includes("text/event-stream")) {
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      try {
        const m = JSON.parse(line.slice(5));
        if (m.id === body.id) msg = m;
      } catch {
        // other event
      }
    }
  } else if (text) {
    msg = JSON.parse(text);
  }
  if (!msg) throw new Error(`no answer (HTTP ${res.status})`);
  if (msg.error) throw new Error(msg.error.message || "error");
  return { sid: session, result: msg.result };
}

async function refreshCatalog() {
  const url = `http://127.0.0.1:${CATALOG_PORT}/mcp`;
  let { sid } = await rpc(url, null, { jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-switch", version: "1" } } });
  await rpc(url, sid, { jsonrpc: "2.0", method: "notifications/initialized" });
  const names = servers();
  const tools = {};
  let cursor;
  let id = 2;
  do {
    const { result } = await rpc(url, sid, { jsonrpc: "2.0", id: id++, method: "tools/list", params: cursor ? { cursor } : {} });
    for (const t of result.tools || []) {
      const target = names.filter((n) => t.name.startsWith(`${n}_`)).sort((a, b) => b.length - a.length)[0];
      if (!target) continue;
      const a = t.annotations || {};
      (tools[target] ||= []).push({ name: t.name.slice(target.length + 1), desc: (t.description || "").split("\n")[0].slice(0, 160),
        ro: typeof a.readOnlyHint === "boolean" ? a.readOnlyHint : null, destructive: a.destructiveHint === true });
    }
    cursor = result.nextCursor;
  } while (cursor);
  fetch(url, { method: "DELETE", headers: { "Mcp-Session-Id": sid } }).catch(() => {});
  // a server that does not answer right now is missing in the list: keep what is known, or its reading tools get locked
  const known = loadCatalog().tools;
  const away = names.filter((n) => !tools[n] && known[n]);
  for (const n of away) tools[n] = known[n];
  for (const list of Object.values(tools)) list.sort((a, b) => a.name.localeCompare(b.name));
  writeAtomic(CATALOG, JSON.stringify({ at: iso(Date.now()), tools }, null, 2));
  const count = Object.values(tools).reduce((n, l) => n + l.length, 0);
  log(`Grants: tool catalog read (${count} tools of ${Object.keys(tools).length} servers${away.length ? `, no answer from ${away.join(", ")}: last known list kept` : ""})`);
  if (render()) log("Grants: gateway rules updated");
}

// ---------- SSH certificate authority ----------
const hostDir = (h) => `${SSH}/grants/${h}`;
function ensureCa() {
  fs.mkdirSync(`${SSH}/grants`, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(`${SSH}/ca`)) {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "mcp-gateway-ca", "-f", `${SSH}/ca`]);
    log("Grants: new SSH certificate authority created");
  }
  return fs.readFileSync(`${SSH}/ca.pub`, "utf8").trim();
}
// a new key and certificate per grant, valid until the grant ends, principal mcp-<host>, no forwarding, no pty
function issueCert(host, minutes) {
  const dir = hostDir(host);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `mcp-${host}`, "-f", `${dir}/key`]);
  execFileSync("ssh-keygen", ["-q", "-s", `${SSH}/ca`, "-I", `mcp-gateway ${host} ${iso(Date.now())}`, "-n", `mcp-${host}`,
    "-V", `-1m:+${minutes}m`, "-O", "clear", `${dir}/key.pub`]);
}
const dropCert = (host) => fs.rmSync(hostDir(host), { recursive: true, force: true });
export function setupCommand(caPub, host) {
  return [
    "umask 022",
    "install -d -m 755 /etc/ssh/mcp-gateway",
    `echo '${caPub}' > /etc/ssh/mcp-gateway/ca.pub`,
    `echo 'mcp-${host}' > /etc/ssh/mcp-gateway/principals-root`,
    "printf '%s\\n' 'TrustedUserCAKeys /etc/ssh/mcp-gateway/ca.pub' 'AuthorizedPrincipalsFile /etc/ssh/mcp-gateway/principals-%u' > /etc/ssh/sshd_config.d/mcp-gateway.conf",
    "sshd -t && systemctl reload ssh && echo OK",
  ].join(" && ");
}

// ---------- audit ----------
function audit(who, text) {
  const line = `${iso(Date.now())} ${who}: ${text}`;
  fs.appendFileSync(AUDIT, `${line}\n`);
  log(`Grants: ${who}: ${text}`);
  const lines = fs.readFileSync(AUDIT, "utf8").split("\n");
  if (lines.length > 600) fs.writeFileSync(AUDIT, lines.slice(-500).join("\n"));
}

// grants that ran out: remove them, delete SSH keys, rewrite the rules
function expire() {
  const s = loadState();
  let changed = false;
  for (const [k, u] of Object.entries(s.grants)) {
    if (!live(u)) {
      delete s.grants[k];
      audit("Ablauf", `${label(k)} wieder nur lesen`);
      changed = true;
    }
  }
  for (const [h, u] of Object.entries(s.ssh)) {
    if (!live(u)) {
      delete s.ssh[h];
      dropCert(h);
      audit("Ablauf", `Root-SSH ${h} beendet, Zertifikat gelöscht`);
      changed = true;
    }
  }
  if (changed) saveState(s);
  render();
}
const label = (k) => (k === "addons" ? "Add-ons (Home Assistant)" : k);

// ---------- page ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (d) => new Date(d).toLocaleString("de-DE", { weekday: "short", hour: "2-digit", minute: "2-digit" });
const dur = (m) => (m < 60 ? `${m} min` : `${m / 60} h`);

function grantCell(kind, name, until) {
  const buttons = DURATIONS.map((m) => `<button name="minutes" value="${m}"${m === DEFAULT_DURATION ? ' class="main"' : ""}>${dur(m)}</button>`).join("");
  const end = live(until) ? `<form method="post" action="end"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="name" value="${esc(name)}"><button>Beenden</button></form>` : "";
  return `<form method="post" action="grant"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="name" value="${esc(name)}">${buttons}</form>${end}`;
}

function page() {
  const s = loadState();
  const cat = loadCatalog();
  const names = servers();
  const caPub = ensureCa();
  const now = new Date();
  const state = (u, base = "nur lesen") => (live(u, now) ? `<b class="on">schreiben bis ${fmt(u)}</b>` : base);
  let rows = `<tr><td><b>Add-ons (Home Assistant)</b><br><small>Optionen lesen und setzen, installieren, starten, stoppen, neu starten, deinstallieren, aktualisieren, Repository hinzufügen</small></td><td>${state(s.grants.addons, "gesperrt")}</td><td>${grantCell("addons", "addons", s.grants.addons)}</td></tr>`;
  for (const n of names) {
    const free = s.modes[n] === "frei";
    const toggle = `<form method="post" action="mode"><input type="hidden" name="name" value="${esc(n)}"><button name="mode" value="${free ? "lesen" : "frei"}">${free ? "auf lesen stellen" : "immer frei"}</button></form>`;
    rows += `<tr><td><b>${esc(n)}</b></td><td>${free ? "immer frei" : state(s.grants[n])}</td><td>${free ? "" : grantCell("server", n, s.grants[n])}${toggle}</td></tr>`;
  }
  for (const h of s.hosts) {
    rows += `<tr><td><b>Root-SSH ${esc(h.name)}</b><br><small>root@${esc(h.address)}</small></td><td>${live(s.ssh[h.name], now) ? `<b class="on">root bis ${fmt(s.ssh[h.name])}</b>` : "gesperrt"}</td><td>${grantCell("ssh", h.name, s.ssh[h.name])}</td></tr>`;
  }
  let tools = "";
  for (const n of names) {
    const list = cat.tools[n] || [];
    const ov = s.classes[n] || {};
    const counts = { lesen: 0, schreiben: 0, gesperrt: 0 };
    const body = list.map((t) => {
      const [auto, why] = autoClass(t);
      const eff = ov[t.name] || auto;
      counts[eff] += 1;
      const opts = ["auto", "lesen", "schreiben", "gesperrt"].map((c) => `<option value="${c}"${(ov[t.name] || "auto") === c ? " selected" : ""}>${c === "auto" ? `automatisch (${auto})` : c}</option>`).join("");
      return `<tr><td><code>${esc(t.name)}</code>${t.destructive ? ' <small class="warn">zerstörend</small>' : ""}<br><small>${esc(t.desc)}</small></td><td><small>${esc(why)}</small></td><td><form method="post" action="class"><input type="hidden" name="target" value="${esc(n)}"><input type="hidden" name="tool" value="${esc(t.name)}"><select name="cls" onchange="this.form.submit()">${opts}</select></form></td></tr>`;
    }).join("");
    tools += `<details><summary><b>${esc(n)}</b>: ${list.length} Tools, ${counts.lesen} lesen, ${counts.schreiben} schreiben, ${counts.gesperrt} gesperrt</summary><table>${body || '<tr><td>Noch keine Tools bekannt.</td></tr>'}</table></details>`;
  }
  const hosts = s.hosts.map((h) => `<details><summary><b>${esc(h.name)}</b> (root@${esc(h.address)}:${h.port})</summary>
<p>Einmal in der Proxmox-Weboberfläche bei diesem Host unter „&gt;_ Shell“ einfügen und Enter drücken. Am Ende steht OK:</p>
<pre>${esc(setupCommand(caPub, h.name))}</pre>
<form method="post" action="hostkey"><input type="hidden" name="name" value="${esc(h.name)}"><button>Host-Schlüssel vergessen</button> <small>nur nach Neuinstallation des Hosts</small></form>
<form method="post" action="host-del"><input type="hidden" name="name" value="${esc(h.name)}"><button>Host entfernen</button></form></details>`).join("");
  let auditLines = "";
  try {
    auditLines = fs.readFileSync(AUDIT, "utf8").trim().split("\n").slice(-30).reverse()
      .map((l) => { const [t, ...rest] = l.split(" "); return `${fmt(t)} ${rest.join(" ")}`; }).join("\n");
  } catch {
    // no entries yet
  }
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP Freigaben</title><style>
body{font:15px system-ui,sans-serif;margin:16px;max-width:1000px;color:#212121;background:#fafafa}
@media(prefers-color-scheme:dark){body{color:#e1e1e1;background:#111}table,pre,details{background:#1c1c1c!important}button,select,input{background:#2a2a2a;color:#e1e1e1}}
table{width:100%;border-collapse:collapse;background:#fff;margin:8px 0}td{border-bottom:1px solid #8883;padding:6px;vertical-align:top}
form{display:inline}button{margin:2px;padding:4px 10px;border-radius:6px;border:1px solid #8888;cursor:pointer}button.main{font-weight:bold}
.on{color:#d32f2f}.warn{color:#d32f2f}details{background:#fff;padding:6px 10px;margin:6px 0;border-radius:6px}pre{white-space:pre-wrap;word-break:break-all;background:#eee;padding:8px}
small{opacity:.75}h2{margin-top:28px}</style></head><body>
<h1>MCP Freigaben</h1>
<p>Claude darf bei deinen Servern standardmäßig nur lesen. <b>Home Assistant selbst (Geräte, Automationen, Dateien, Neustart) kann Claude immer ändern</b>, gesperrt sind dort nur die Add-on-Werkzeuge. Hier gibst du Schreiben, die Add-on-Werkzeuge oder Root-SSH für eine feste Zeit frei. Danach gilt automatisch wieder nur lesen. Claude kann diese Seite nicht öffnen.</p>
<table>${rows}</table>
<h2>Tools: lesen oder schreiben</h2>
<p><small>„lesen“ geht immer, „schreiben“ nur während einer Freigabe oder bei „immer frei“, „gesperrt“ nie. Stand der Liste: ${cat.at ? fmt(cat.at) : "noch nicht gelesen"}.</small>
<form method="post" action="catalog"><button>Liste neu lesen</button></form></p>${tools || "<p>Keine weiteren Server eingetragen.</p>"}
<h2>Root-SSH auf Proxmox</h2>
<p><small>Während einer Freigabe bekommt Claude ein Zertifikat für root auf diesem Host, das genau bis zum Ende gilt. Befehle in Containern laufen dann über <code>pct exec</code>. Ohne Freigabe gibt es kein gültiges Zertifikat. Ein Befehl, der bei „Beenden“ schon läuft, endet erst mit seinem Zeitlimit (höchstens 10 min).</small></p>
${hosts}
<form method="post" action="host-add"><input name="name" placeholder="Name, z. B. pve" pattern="[a-z0-9][a-z0-9-]*" required size="12"> <input name="address" placeholder="IP-Adresse" required size="16"> <input name="port" value="22" size="4"> <button>Host hinzufügen</button></form>
<h2>Protokoll</h2><pre>${esc(auditLines) || "noch leer"}</pre>
</body></html>`;
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => {
      b += c;
      if (b.length > 10000) req.destroy();
    });
    req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(b))));
  });
}

async function handle(req, res) {
  const ip = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!ALLOWED.has(ip)) {
    res.writeHead(403).end("only through Home Assistant");
    return;
  }
  const action = new URL(req.url, "http://x").pathname.replace(/^\/+/, "");
  const prefix = req.headers["x-ingress-path"] || "";
  if (req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "SAMEORIGIN" });
    res.end(page());
    return;
  }
  if (req.method !== "POST" || req.headers["sec-fetch-site"] === "cross-site") {
    res.writeHead(405).end();
    return;
  }
  const f = await readBody(req);
  const who = req.headers["x-remote-user-display-name"] || req.headers["x-remote-user-name"] || "Home Assistant";
  const s = loadState();
  const names = servers();
  const minutes = Number(f.minutes);
  let error = "";
  if (action === "grant" && DURATIONS.includes(minutes)) {
    const until = iso(Date.now() + minutes * 60000);
    if (f.kind === "addons") {
      s.grants.addons = until;
      audit(who, `Add-ons (Home Assistant) frei für ${dur(minutes)}`);
    } else if (f.kind === "server" && names.includes(f.name)) {
      s.grants[f.name] = until;
      audit(who, `${f.name} schreiben für ${dur(minutes)}`);
    } else if (f.kind === "ssh" && s.hosts.some((h) => h.name === f.name)) {
      issueCert(f.name, minutes);
      s.ssh[f.name] = until;
      audit(who, `Root-SSH ${f.name} für ${dur(minutes)}, neues Zertifikat`);
    } else error = "unbekannt";
  } else if (action === "end") {
    if (f.kind === "ssh") {
      delete s.ssh[f.name];
      dropCert(f.name);
      audit(who, `Root-SSH ${f.name} beendet, Zertifikat gelöscht`);
    } else {
      delete s.grants[f.kind === "addons" ? "addons" : f.name];
      audit(who, `${label(f.kind === "addons" ? "addons" : f.name)} beendet, wieder nur lesen`);
    }
  } else if (action === "mode" && names.includes(f.name) && ["lesen", "frei"].includes(f.mode)) {
    if (f.mode === "frei") s.modes[f.name] = "frei";
    else delete s.modes[f.name];
    delete s.grants[f.name];
    audit(who, `${f.name}: ${f.mode === "frei" ? "immer frei" : "nur lesen"}`);
  } else if (action === "class" && names.includes(f.target) && ["auto", "lesen", "schreiben", "gesperrt"].includes(f.cls) && /^[\w.-]{1,128}$/.test(f.tool || "")) {
    s.classes[f.target] ||= {};
    if (f.cls === "auto") delete s.classes[f.target][f.tool];
    else s.classes[f.target][f.tool] = f.cls;
    audit(who, `${f.target}_${f.tool}: ${f.cls === "auto" ? "automatisch" : f.cls}`);
  } else if (action === "host-add" && /^[a-z0-9][a-z0-9-]{0,30}$/.test(f.name || "") && /^[A-Za-z0-9.:-]{1,253}$/.test(f.address || "")
    && Number(f.port) > 0 && Number(f.port) < 65536 && !s.hosts.some((h) => h.name === f.name)) {
    s.hosts.push({ name: f.name, address: f.address, port: Number(f.port) });
    audit(who, `SSH-Host ${f.name} (${f.address}:${Number(f.port)}) hinzugefügt`);
  } else if (action === "host-del" && s.hosts.some((h) => h.name === f.name)) {
    s.hosts = s.hosts.filter((h) => h.name !== f.name);
    delete s.ssh[f.name];
    dropCert(f.name);
    forgetHostKey(f.name);
    audit(who, `SSH-Host ${f.name} entfernt`);
  } else if (action === "hostkey" && s.hosts.some((h) => h.name === f.name)) {
    forgetHostKey(f.name);
    audit(who, `Host-Schlüssel von ${f.name} vergessen`);
  } else if (action === "catalog") {
    refreshCatalog().catch((e) => log(`Grants: tool catalog not readable: ${e.message}`));
  } else error = "ungültige Eingabe";
  if (!error) {
    saveState(s);
    render();
  }
  res.writeHead(303, { Location: `${prefix}/` }).end();
}

function forgetHostKey(name) {
  try {
    execFileSync("ssh-keygen", ["-q", "-R", name, "-f", `${SSH}/known_hosts`], { stdio: "ignore" });
  } catch {
    // not known
  }
}

async function serve() {
  ensureCa();
  expire();
  http.createServer((req, res) => handle(req, res).catch((e) => {
    log(`Grants: page error: ${e.message}`);
    if (!res.headersSent) res.writeHead(500).end();
  })).listen(PAGE_PORT);
  log(`Grants: page "MCP Freigaben" in the Home Assistant sidebar`);
  setInterval(expire, 15000);
  // read the tool catalog once the gateway is up, then every hour (new tools of a server)
  for (let i = 0; ; i++) {
    try {
      await refreshCatalog();
      break;
    } catch (e) {
      if (i === 30) log(`Grants: tool catalog not readable yet: ${e.message}`);
      await new Promise((r) => setTimeout(r, 10000));
    }
  }
  setInterval(() => refreshCatalog().catch((e) => log(`Grants: tool catalog not readable: ${e.message}`)), 3600000);
}

if (process.argv[2] === "render") render();
else if (process.argv[2] === "serve") serve();
