// Sets up the "Nabu Casa - Webhook Proxy for HA MCP" add-on for this gateway:
// adds its repository, installs it, points it at this gateway, turns on the
// sign-in with a Home Assistant account (OAuth ha_auth), starts it and then
// shows the claude.ai address from its log. It does this through the
// add-on API of the HA Vibecode Agent (with the Agent Key), so the gateway
// itself needs no Supervisor rights. If anything fails it prints the manual
// steps and the gateway keeps running.
const target = process.argv[2];
const AGENT = (process.env.HA_AGENT_URL || "").replace(/\/+$/, "");
const KEY = process.env.HA_AGENT_KEY || "";
const REPO = "https://github.com/homeassistant-ai/ha-mcp";
const NAME = "Nabu Casa - Webhook Proxy for HA MCP";
const log = (m) => console.log(`[mcp-gateway] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Calls the agent's /api/addons API. It answers {success, message, data}.
async function api(method, path, body, timeoutMs = 60000) {
  const res = await fetch(`${AGENT}/api/addons${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  if (!res.ok || json.success === false) {
    throw new Error(`${method} ${path}: ${json.message || json.detail || `HTTP ${res.status}`}`.slice(0, 300));
  }
  return json;
}

function manual(reason) {
  log(`Automatic Webhook Proxy setup did not work: ${reason}`);
  log(`Set it up by hand: add the repository ${REPO}, install "${NAME}",`);
  log(`set its option mcp_server_url to the address above, turn on enable_oauth with oauth_mode ha_auth,`);
  log(`start it and restart Home Assistant when a repair asks for it.`);
}

async function findProxy() {
  const res = await api("GET", "/store?full_list=true&search=ha_mcp_webhook_proxy");
  return (res.data?.addons || []).find((a) => typeof a.slug === "string" && a.slug.endsWith("_ha_mcp_webhook_proxy"));
}

// Reads the proxy's log until it shows its claude.ai address (up to one hour).
async function watchLog(slug, oauth) {
  const said = new Set();
  const once = (key, lines) => {
    if (said.has(key)) return;
    said.add(key);
    lines.forEach(log);
  };
  for (let i = 0; i < 360; i++) {
    let text = "";
    try {
      text = (await api("GET", `/${slug}/logs?lines=300`)).logs || "";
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
      if (oauth) {
        log("Sign-in: with a Home Assistant account. Keep the sign-in settings Claude");
        log("detects and leave Client ID and Secret empty.");
      }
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
  if (!AGENT || !KEY) return manual("no HA Vibecode Agent configured");
  let proxy = await findProxy();
  if (!proxy) {
    log(`Adding the repository ${REPO}`);
    await api("POST", "/repositories/add", { repository_url: REPO }, 300000);
    proxy = await findProxy();
    if (!proxy) return manual("the add-on is not in the store");
  }
  const slug = proxy.slug;
  if (!proxy.installed) {
    log(`Installing "${NAME}" (takes a minute or two)`);
    await api("POST", `/${slug}/install`, undefined, 900000);
  }
  const info = (await api("GET", `/${slug}/info`)).data || {};
  const options = info.options || {};
  const wanted = { ...options, mcp_server_url: target };
  // Sign-in with a Home Assistant account (OAuth "ha_auth") unless the user
  // already chose something in the proxy's options.
  if (options.enable_oauth === undefined) {
    log("Turning on sign-in with a Home Assistant account for the Webhook Proxy");
    wanted.enable_oauth = true;
    wanted.oauth_mode = "ha_auth";
  }
  const changed = JSON.stringify(wanted) !== JSON.stringify(options);
  if (changed) {
    log("Pointing the Webhook Proxy at this gateway");
    await api("POST", `/${slug}/options`, { options: wanted });
  }
  const oauth = wanted.enable_oauth === true;
  if (info.state !== "started") {
    log("Starting the Webhook Proxy");
    await api("POST", `/${slug}/start`, undefined, 300000);
  } else if (changed) {
    log("Restarting the Webhook Proxy");
    await api("POST", `/${slug}/restart`, undefined, 300000);
  } else {
    log("Webhook Proxy already set up");
  }
  await watchLog(slug, oauth);
}

main().catch((err) => manual(err.message));
