// The MCP server "ssh": single commands as root on a Proxmox host, only during a grant. `ssh` is a fake that
// notes its arguments and runs the command like a host would: it goes on when the connection breaks.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { describe, test } from "node:test";
import { bug, dataDir, inMinutes, start, until } from "./helpers.mjs";

const HOSTS = [{ name: "pve", address: "192.0.2.10", port: 22 }, { name: "nas", address: "2001:db8::10", port: 2222 }];
const FAKE_SSH = `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:fs").writeFileSync(process.env.SSH_ARGS, JSON.stringify(args));
const p = require("node:child_process").spawn("sh", ["-c", args.at(-1)], { detached: true, env: { ...process.env, SHELL: "/bin/bash" }, stdio: ["ignore", "pipe", "pipe"] });
p.stdout.pipe(process.stdout);
p.stderr.pipe(process.stderr);
p.on("close", (code) => { process.exitCode = code; });
`;

// Starts the server. Grants: { pve: <end> }; hosts with a grant get a certificate unless told otherwise.
function connect(t, { grants = {}, certificates = Object.keys(grants), waits } = {}) {
  const dir = dataDir(t, { state: { hosts: HOSTS, ssh: grants } });
  fs.mkdirSync(`${dir}/bin`);
  fs.writeFileSync(`${dir}/bin/ssh`, FAKE_SSH, { mode: 0o755 });
  for (const host of certificates) {
    fs.mkdirSync(`${dir}/ssh/grants/${host}`, { recursive: true });
    fs.writeFileSync(`${dir}/ssh/grants/${host}/key-cert.pub`, "");
  }
  const p = start(t, "ssh-mcp.mjs", [], { waits, env: { MCP_DATA: dir, SSH_ARGS: `${dir}/args`, PATH: `${dir}/bin${path.delimiter}${process.env.PATH}` } });
  const waiting = new Map(), unasked = [];
  readline.createInterface({ input: p.stdout }).on("line", (line) => {
    const m = JSON.parse(line);
    (waiting.get(m.id) ?? ((x) => unasked.push(x)))(m);
    waiting.delete(m.id);
  });
  let id = 0;
  const request = (method, params) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const call = async (name, args) => {
    const { result } = await request("tools/call", { name, arguments: args });
    assert.deepEqual([result.content.length, result.content[0].type], [1, "text"]);
    return { text: result.content[0].text, isError: result.isError };
  };
  return { dir, process: p, unasked, request, call, exec: (command, more) => call("exec", { host: "pve", command, ...more }),
    setGrants: (ssh) => fs.writeFileSync(`${dir}/switch.json`, JSON.stringify({ hosts: HOSTS, ssh })),
    args: () => (fs.existsSync(`${dir}/args`) ? JSON.parse(fs.readFileSync(`${dir}/args`, "utf8")) : null) };
}
const granted = (t, more) => connect(t, { grants: { pve: inMinutes(30) }, ...more });

describe("without a grant", () => {
  test("no command reaches a host", async (t) => {
    for (const [what, options] of [
      ["no grant", {}],
      ["a grant that ran out", { grants: { pve: "2026-01-01T00:00:00Z" } }],
      ["a grant for another host", { grants: { nas: inMinutes(30) }, certificates: ["nas", "pve"] }],
      ["no certificate", { grants: { pve: inMinutes(30) }, certificates: [] }],
      ["an unreadable date", { grants: { pve: "bald" } }],
    ]) {
      const ssh = connect(t, options);
      const r = await ssh.exec("id");
      assert.ok(r.isError && r.text.startsWith('No root grant for pve. Ask the user to grant "Root-SSH pve"'), `${what}: ${r.text}`);
      assert.equal(ssh.args(), null, what);
    }
  });

  test("a grant counts from the moment it is given until it is ended", async (t) => {
    const ssh = connect(t, { certificates: ["pve"] });
    assert.ok((await ssh.exec("id -u")).isError);
    ssh.setGrants({ pve: inMinutes(30) });
    assert.ok(!(await ssh.exec("true")).isError);
    ssh.setGrants({});
    assert.match((await ssh.exec("true")).text, /^No root grant/);
  });

  test("damaged settings mean no hosts", async (t) => {
    const ssh = granted(t);
    fs.writeFileSync(`${ssh.dir}/switch.json`, "{");
    assert.deepEqual(await ssh.exec("id"), { text: "Unknown host pve. Known: none", isError: true });
    assert.match((await ssh.call("hosts")).text, /No hosts yet/);
  });
});

describe("a command", () => {
  test("goes to the chosen host with its own key, as one argument", async (t) => {
    const ssh = connect(t, { grants: { pve: inMinutes(30), nas: inMinutes(30) } });
    const command = `printf '%s|' "a  b" '$HOME' "\\$(id)" ; echo \`echo ü\` # "end"\nexit 3`;
    assert.deepEqual(await ssh.call("exec", { host: "nas", command }), { text: "exit 3\na  b|$HOME|$(id)|ü\n", isError: true });
    const args = ssh.args();
    assert.deepEqual([args.at(-3), args.at(-2)], ["root@2001:db8::10", "--"]);
    const option = (name) => args[args.indexOf(name) + 1];
    assert.deepEqual([option("-i"), option("-p")], [`${ssh.dir}/ssh/grants/nas/key`, "2222"]);
    const options = args.filter((_, i) => args[i - 1] === "-o");
    for (const o of [`CertificateFile=${ssh.dir}/ssh/grants/nas/key-cert.pub`, "IdentitiesOnly=yes", "BatchMode=yes", "HostKeyAlias=nas",
      "StrictHostKeyChecking=accept-new", `UserKnownHostsFile=${ssh.dir}/ssh/known_hosts`]) assert.ok(options.includes(o), o);
  });

  test("answers with exit code and both outputs", async (t) => {
    const ssh = granted(t);
    assert.deepEqual(await ssh.exec("echo out; echo err >&2"), { text: "exit 0\nout\nerr\n", isError: false });
    assert.deepEqual(await ssh.exec("echo no >&2; exit 1"), { text: "exit 1\nno\n", isError: true });
    assert.deepEqual(await ssh.exec("exit 255"), { text: "exit 255\n", isError: true });
  });

  test("runs the command in root's login shell, quotes included", async (t) => {
    const r = await granted(t).exec(`[[ "it's" == it* ]] && printf '%s\\n' "$0 $((1+1))" 'a "b"'`);
    assert.deepEqual(r, { text: 'exit 0\n/bin/bash 2\na "b"\n', isError: false });
  });

  test("needs a known host and something to run", async (t) => {
    const ssh = granted(t);
    assert.deepEqual(await ssh.call("exec", { host: "other", command: "id" }), { text: "Unknown host other. Known: pve, nas", isError: true });
    for (const command of [undefined, "", "  \n", 7, ["id"]]) assert.deepEqual(await ssh.exec(command), { text: "command is empty", isError: true });
    assert.ok((await ssh.call("reboot", { host: "pve" })).isError);
    assert.equal(ssh.args(), null);
  });

  test("explains what to do when the host refuses", async (t) => {
    const ssh = granted(t);
    assert.match((await ssh.exec("echo 'root@192.0.2.10: Permission denied (publickey).' >&2; exit 255")).text, /^SSH refused .*\nIs the setup command .* applied on pve\?$/);
    assert.match((await ssh.exec("printf '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\\nHost key verification failed.\\n' >&2; exit 255")).text,
      /^Host key of pve changed\. Only after a reinstall: the user clicks "Host-Schlüssel vergessen"/);
    assert.equal((await ssh.exec("echo 'cat: x: Permission denied' >&2; exit 1")).text, "exit 1\ncat: x: Permission denied\n");
  });

  test("two at a time do not wait for each other", async (t) => {
    const ssh = granted(t);
    const order = [];
    await Promise.all([ssh.exec("sleep 1; echo slow"), ssh.exec("echo quick")].map(async (r) => order.push((await r).text)));
    assert.deepEqual(order, ["exit 0\nquick\n", "exit 0\nslow\n"]);
  });
});

describe("the time limit", () => {
  test("stops waiting after the given seconds", async (t) => {
    const ssh = granted(t);
    const begin = Date.now();
    const r = await ssh.exec("echo begin; sleep 5", { timeout: 1 });
    assert.ok(Date.now() - begin >= 1000 && Date.now() - begin < 4000);
    assert.ok(r.isError && r.text.includes("begin\n") && r.text.endsWith("[stopped after 1 s]"), r.text);
  });

  test("is 60 s, at least 1 s and at most 600 s", async (t) => {
    const ssh = granted(t, { waits: { all: 100 } });
    for (const [timeout, seconds] of [[undefined, 60], ["x", 60], [0, 60], [-5, 1], [90, 90], [600, 600], [86400, 600]]) {
      assert.match((await ssh.exec("sleep 2", { timeout })).text, new RegExp(`stopped after ${seconds} s`));
    }
  });

  test("is never longer than the grant", async (t) => {
    const ssh = connect(t, { grants: { pve: inMinutes(0.05) } });
    assert.match((await ssh.exec("sleep 9")).text, /stopped after [123] s/);
  });

  test("an exit code 124 of the command itself is not taken for the limit", async (t) => {
    assert.deepEqual(await granted(t).exec("exit 124"), { text: "exit 124\n", isError: true });
  });

  // the answer says "stopped"
  test("ends the command on the host too", async (t) => {
    const ssh = granted(t);
    const [run, count] = [`${ssh.dir}/run`, `${ssh.dir}/count`];
    fs.writeFileSync(run, "");
    const r = await ssh.exec(`i=0; while [ -e ${run} ]; do i=$((i+1)); echo $i > ${count}; sleep 0.1; done`, { timeout: 1 });
    assert.match(r.text, /stopped after 1 s/);
    const before = fs.readFileSync(count, "utf8");
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    const after = fs.readFileSync(count, "utf8");
    fs.rmSync(run);
    assert.equal(after, before);
  });
});

describe("long output", () => {
  const letters = (n) => `head -c ${n} /dev/zero | tr '\\0' x`;
  const x = "x".repeat(60000);

  test("is cut at 60 kB with a note", async (t) => {
    const { text, isError } = await granted(t).exec(letters(300000));
    assert.ok(text === `exit 0\n${x}\n[output cut]` && !isError, text.slice(-50));
  });

  test("up to 60 kB is complete", async (t) => {
    const { text } = await granted(t).exec(letters(60000));
    assert.ok(text === `exit 0\n${x}`, text.slice(-50));
  });

  bug("HG-11", "is never cut without a note", async (t) => {
    const { text } = await granted(t).exec(letters(60001));
    assert.ok(text.endsWith("[output cut]"), text.slice(-50));
  });

  bug("HG-11", "does not hide that the command was stopped", async (t) => {
    const { text } = await granted(t).exec(`${letters(300000)}; sleep 5`, { timeout: 1 });
    assert.ok(text.includes("stopped after 1 s"), text.slice(-50));
  });

  bug("HG-11", "keeps every character", async (t) => {
    const euro = "printf '\\342\\202'; sleep 0.05; printf '\\254'; sleep 0.05"; // arrives in two parts
    const { text } = await granted(t).exec(`for i in 1 2 3 4 5 6 7 8; do ${euro}; done`);
    assert.equal(text, "exit 0\n€€€€€€€€");
  });
});

test("the protocol: tools, grants with their end, unknown methods", async (t) => {
  const end = inMinutes(30);
  const ssh = connect(t, { grants: { pve: end, nas: "2026-01-01T00:00:00Z" } });
  ssh.process.stdin.write('not JSON\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await ssh.request("initialize", { protocolVersion: "2025-03-26" })).result.protocolVersion, "2025-03-26");
  assert.deepEqual((await ssh.request("ping")).result, {});
  assert.deepEqual(ssh.unasked, []); // no answer to a notification
  const { tools } = (await ssh.request("tools/list")).result;
  assert.deepEqual(tools.map((x) => [x.name, x.annotations]), [["hosts", { readOnlyHint: true }], ["exec", { readOnlyHint: false, destructiveHint: true }]]);
  assert.deepEqual(JSON.parse((await ssh.call("hosts")).text),
    [{ name: "pve", address: "192.0.2.10", root_until: end }, { name: "nas", address: "2001:db8::10", root_until: null }]);
  assert.equal((await ssh.request("resources/list")).error.code, -32601);
  ssh.process.stdin.end();
  await until(() => ssh.process.exitCode !== null, "the end of the server");
  assert.equal(ssh.process.exitCode, 0);
});
