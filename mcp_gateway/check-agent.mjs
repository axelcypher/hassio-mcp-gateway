// Checks once at start whether the HA Vibecode Agent answers and accepts the key.
// Only prints a hint; the gateway starts either way.
const [url, key] = process.argv.slice(2);
const get = (path, headers = {}) =>
  fetch(url.replace(/\/+$/, "") + path, { headers, signal: AbortSignal.timeout(5000) });
try {
  const health = await get("/api/health");
  if (!health.ok) throw new Error(`HTTP ${health.status}`);
  const auth = await get("/api/logs/?limit=1", { Authorization: `Bearer ${key}` });
  if (auth.status === 401 || auth.status === 403) {
    console.log(`[mcp-gateway] WARNING: the HA Vibecode Agent rejects the Agent Key. Copy it again from the agent's web UI.`);
  } else {
    console.log(`[mcp-gateway] HA Vibecode Agent reachable, Agent Key accepted`);
  }
} catch (err) {
  console.log(`[mcp-gateway] WARNING: HA Vibecode Agent not reachable at ${url} (${err.message}). Is it installed and started?`);
}
