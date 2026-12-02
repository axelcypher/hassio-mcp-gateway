// Sets up the "Nabu Casa - Webhook Proxy for HA MCP" add-on for this gateway:
// adds its repository, installs it, points it at this gateway, starts it and
// then shows the claude.ai address from its log. Runs next to the gateway;
// if anything fails it prints the manual steps and the gateway keeps running.
const target = process.argv[2];
const TOKEN = process.env.SUPERVISOR_TOKEN || "";
const SUPERVISOR = process.env.SUPERVISOR_URL || "http://supervisor";
const REPO = "https://github.com/homeassistant-ai/ha-mcp";
const NAME = "Nabu Casa - Webhook Proxy for HA MCP";
const log = (m) => console.log(`[mcp-gateway] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body, timeoutMs = 30000) {
  const res = await fetch(SUPERVISOR + path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
  if (path.endsWith("/logs")) return text;
  try {
    return JSON.parse(text).data ?? {};
  } catch {
    return {};
  }
}

function manual(reason) {
  log(`Automatic Webhook Proxy setup did not work: ${reason}`);
  log(`Set it up by hand: add the repository ${REPO}, install "${NAME}",`);
  log(`set its option mcp_server_url to the address above, start it and restart Home Assistant when a repair asks for it.`);
}

async function findProxy() {
  const store = await api("GET", "/store");
  return (store.addons || []).find((a) => typeof a.slug === "string" && a.slug.endsWith("_ha_mcp_webhook_proxy"));
}

async function install(slug) {
  try {
    await api("POST", `/store/addons/${slug}/install`, undefined, 900000);
  } catch (err) {
    if (!/HTTP 40[45]/.test(err.message)) throw err;
    await api("POST", `/addons/${slug}/install`, undefined, 900000);
  }
}

// Reads the proxy's log until it shows its claude.ai address (up to one hour).
async function watchLog(slug) {
  const said = new Set();
  const once = (key, lines) => {
    if (said.has(key)) return;
    said.add(key);
    lines.forEach(log);
  };
  for (let i = 0; i < 360; i++) {
    let text = "";
    try {
      text = await api("GET", `/addons/${slug}/logs`);
    } catch {
      // the proxy may be restarting
    }
    const start = text.lastIndexOf("Starting Webhook Proxy for HA MCP");
    const run = start >= 0 ? text.slice(start) : text;
    const url = run.match(/MCP Server URL \(remote\): (https:\/\/[^\s<]+)/);
    if (url) {
      log("============================================================");
      log("Address for claude.ai (Settings > Connectors > Add custom connector).");
      log("It gives admin access to Home Assistant, keep it like a password:");
      log(url[1]);
      log("============================================================");
      return;
    }
    if (run.includes("<your-external-url>")) {
      once("remote", [
        "The Webhook Proxy found no Nabu Casa address. Turn on remote control under",
        "Settings > Home Assistant Cloud, then restart this add-on.",
      ]);
    } else if (run.includes("RESTART HOME ASSISTANT")) {
      once("restart", [
        "Restart Home Assistant now (Settings > System > Repairs or Restart). Needed only once.",
        "The address for claude.ai appears here afterwards.",
      ]);
    }
    await sleep(10000);
  }
  log(`The Webhook Proxy has not shown its address yet. Look at the log of "${NAME}".`);
}

async function main() {
  if (!TOKEN) return manual("no access to the Supervisor");
  let proxy = await findProxy();
  if (!proxy) {
    log(`Adding the repository ${REPO}`);
    await api("POST", "/store/repositories", { repository: REPO }, 300000);
    proxy = await findProxy();
    if (!proxy) return manual("the add-on is not in the store");
  }
  const slug = proxy.slug;
  if (!proxy.installed) {
    log(`Installing "${NAME}" (takes a minute or two)`);
    await install(slug);
  }
  const info = await api("GET", `/addons/${slug}/info`);
  const options = info.options || {};
  const changed = options.mcp_server_url !== target;
  if (changed) {
    log("Pointing the Webhook Proxy at this gateway");
    await api("POST", `/addons/${slug}/options`, { options: { ...options, mcp_server_url: target } });
  }
  if (info.state !== "started") {
    log("Starting the Webhook Proxy");
    await api("POST", `/addons/${slug}/start`, undefined, 300000);
  } else if (changed) {
    log("Restarting the Webhook Proxy");
    await api("POST", `/addons/${slug}/restart`, undefined, 300000);
  } else {
    log("Webhook Proxy already set up");
  }
  await watchLog(slug);
}

main().catch((err) => manual(err.message));
