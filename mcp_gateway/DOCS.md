# MCP Gateway

One MCP endpoint for Claude that bundles the
[HA Vibecode Agent](https://github.com/Coolver/home-assistant-vibecode-agent)
(admin access to Home Assistant, about 100 tools, git history with rollback)
and, optionally, an Obsidian MCP server. Built on
[agentgateway](https://agentgateway.dev) 1.7.0.

The gateway has no port on your network. It listens only inside Home Assistant,
on a random secret path. To reach it from claude.ai, put the
[Nabu Casa - Webhook Proxy for HA MCP](https://github.com/homeassistant-ai/ha-mcp)
in front of it.

## Setup

1. **HA Vibecode Agent:** add the repository
   `https://github.com/Coolver/home-assistant-vibecode-agent`, install and start
   **HA Vibecode Agent**, click **Open Web UI** and copy the **Agent Key**.
2. **This add-on:** add the repository
   `https://github.com/axelcypher/hassio-mcp-gateway`, install **MCP Gateway**,
   paste the Agent Key into **Configuration**, save, start. The log shows
   `HA Vibecode Agent reachable, Agent Key accepted` and, between two lines of
   dashes, the `mcp_server_url` for the Webhook Proxy.
3. **Remote access (Nabu Casa):** add the repository
   `https://github.com/homeassistant-ai/ha-mcp`, install
   **Nabu Casa - Webhook Proxy for HA MCP** (not the "(Dev)" one, not
   "Home Assistant MCP Server"), set `mcp_server_url` to the address from step 2,
   start it and restart Home Assistant when the repair asks for it. Its log then
   shows `MCP Server URL (remote): https://….ui.nabu.casa/api/webhook/mcp_…`.
4. **claude.ai:** Settings > Connectors > Add custom connector, paste that URL,
   keep the sign-in settings Claude detects.

The remote URL gives admin access to your Home Assistant. Treat it like a
password. For a second factor, enable `enable_oauth` with `oauth_mode: ha_auth`
in the Webhook Proxy (sign-in with your Home Assistant account, see its
documentation) and re-add the connector.

## Options

| Option | Needed | Meaning |
| --- | --- | --- |
| `ha_agent_key` | yes | Agent Key from the HA Vibecode Agent's web UI |
| `ha_agent_url` | no | Defaults to `http://a22e6bb0-home-assistant-cursor-agent:8099`, the agent's internal address when its repository was added with the URL above |
| `obsidian_url` | no | Obsidian MCP server, e.g. `http://192.168.1.20:27123/mcp/` for the Obsidian plugin "Local REST API" (enable its HTTP server and bind it to your LAN address) |
| `obsidian_token` | no | Its API key, sent as `Authorization: Bearer` |

Tools appear as `homeassistant_…` and `obsidian_…`. If Obsidian is offline,
the Home Assistant tools keep working.

## Troubleshooting

| Log line or symptom | Fix |
| --- | --- |
| `Agent Key is missing` | paste the Agent Key, save, start |
| `rejects the Agent Key` | copy the key again from the agent's web UI |
| `HA Vibecode Agent not reachable` | start the agent; if it runs, read the hostname on its Info page and set `ha_agent_url` to `http://<hostname>:8099` |
| Webhook Proxy cannot reach the gateway | set the port in this add-on's Network tab to 3000 and use `http://<Home Assistant IP>:3000/private_…` (same path) as `mcp_server_url` |

The secret path stays the same across restarts and updates. Reinstalling the
add-on creates a new one.
