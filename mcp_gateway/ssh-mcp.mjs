// MCP server (stdio) "ssh": runs single commands as root on a Proxmox host, with the short-lived certificate
// that the page "MCP Freigaben" issues for a grant. Without a grant there is no certificate and the gateway
// refuses the tool anyway. Hosts and grants are read from /data/switch.json at every call.
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const DATA = process.env.MCP_DATA || "/data";
const SSH = `${DATA}/ssh`;
const MAX_OUTPUT = 60000;

const state = () => {
  try {
    return { hosts: [], ssh: {}, ...JSON.parse(fs.readFileSync(`${DATA}/switch.json`, "utf8")) };
  } catch {
    return { hosts: [], ssh: {} };
  }
};
const live = (u) => Boolean(u) && new Date(u) > new Date();
const NO_GRANT = (h) => `No root grant for ${h}. Ask the user to grant "Root-SSH ${h}" on the page "MCP Freigaben" in the Home Assistant sidebar (30 min, 2 h or 8 h), then try again.`;

const TOOLS = [
  {
    name: "hosts",
    description: "Lists the Proxmox hosts reachable as root over SSH and whether a root grant is active (and until when, UTC).",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "exec",
    description: "Runs one shell command as root on a Proxmox host. Only while the user has granted root for that host. " +
      "Commands in a container: `pct exec <id> -- <command>`, in a VM with guest agent: `qm guest exec <id> -- <command>`. " +
      "Not interactive (no editors, no pct enter). Output is cut at 60 kB. " +
      "The command is ended at its timeout; start longer work with systemd-run.",
    inputSchema: {
      type: "object",
      properties: {
        host: { type: "string", description: "host name as listed by hosts" },
        command: { type: "string", description: "shell command, runs in sh on the host" },
        timeout: { type: "integer", description: "seconds, default 60, at most 600" },
      },
      required: ["host", "command"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
];

// `timeout` ends the command on the host as well: without a terminal it would go on when only the connection ends.
// $SHELL is root's login shell (set by sshd), the one that runs the command without `timeout`: bash syntax keeps working
function run(host, command, timeout) {
  const limited = `timeout -k 5 ${timeout} "\${SHELL:-sh}" -c '${command.replaceAll("'", "'\\''")}'`;
  const dir = `${SSH}/grants/${host.name}`;
  const args = ["-i", `${dir}/key`, "-o", `CertificateFile=${dir}/key-cert.pub`, "-o", "IdentitiesOnly=yes",
    "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", `UserKnownHostsFile=${SSH}/known_hosts`,
    "-o", "GlobalKnownHostsFile=/dev/null", "-o", "StrictHostKeyChecking=accept-new", "-o", `HostKeyAlias=${host.name}`,
    "-o", "LogLevel=ERROR", "-p", String(host.port || 22), `root@${host.address}`, "--", limited];
  return new Promise((resolve) => {
    const p = spawn("ssh", args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let cut = false;
    const add = (d) => {
      if (out.length < MAX_OUTPUT) out += d.toString();
      else cut = true;
    };
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    const begin = Date.now();
    let lost = false;
    const timer = setTimeout(() => { // the host does not answer any more
      lost = true;
      p.kill("SIGKILL");
    }, (timeout + 10) * 1000);
    p.on("close", (code) => {
      clearTimeout(timer);
      if (lost || ([124, 137].includes(code) && Date.now() - begin >= timeout * 1000)) out += `\n[stopped after ${timeout} s]`;
      resolve({ code, text: out.slice(0, MAX_OUTPUT) + (cut ? "\n[output cut]" : "") });
    });
  });
}

async function call(name, args = {}) {
  const s = state();
  if (name === "hosts") {
    const list = s.hosts.map((h) => ({ name: h.name, address: h.address, root_until: live(s.ssh[h.name]) ? s.ssh[h.name] : null }));
    return { text: JSON.stringify(list.length ? list : "No hosts yet. The user adds them on the page \"MCP Freigaben\".", null, 2) };
  }
  if (name === "exec") {
    const host = s.hosts.find((h) => h.name === args.host);
    if (!host) return { error: `Unknown host ${args.host}. Known: ${s.hosts.map((h) => h.name).join(", ") || "none"}` };
    if (!live(s.ssh[host.name]) || !fs.existsSync(`${SSH}/grants/${host.name}/key-cert.pub`)) return { error: NO_GRANT(host.name) };
    if (typeof args.command !== "string" || !args.command.trim()) return { error: "command is empty" };
    const left = Math.ceil((new Date(s.ssh[host.name]) - Date.now()) / 1000);
    const timeout = Math.min(Math.max(Math.ceil(Number(args.timeout)) || 60, 1), 600, left);
    const r = await run(host, args.command, timeout);
    if (r.code === 255 && /Permission denied|certificate/i.test(r.text)) {
      return { error: `SSH refused (exit 255): ${r.text.trim()}\nIs the setup command from the page "MCP Freigaben" applied on ${host.name}?` };
    }
    if (r.code === 255 && /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(r.text)) {
      return { error: `Host key of ${host.name} changed. Only after a reinstall: the user clicks "Host-Schlüssel vergessen" on the page.` };
    }
    return { text: `exit ${r.code}\n${r.text}`, isError: r.code !== 0 };
  }
  return { error: `unknown tool ${name}` };
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = msg;
  if (id === undefined) return;
  if (method === "initialize") {
    send({ jsonrpc: "2.0", id, result: { protocolVersion: params.protocolVersion || "2025-06-18",
      capabilities: { tools: {} }, serverInfo: { name: "mcp-gateway-ssh", version: "1" } } });
  } else if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
  } else if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
  } else if (method === "tools/call") {
    const r = await call(params.name, params.arguments);
    const text = r.error ?? r.text;
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: Boolean(r.error || r.isError) } });
  } else {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method ${method}` } });
  }
});
