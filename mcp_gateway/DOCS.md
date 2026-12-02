# MCP Gateway

One MCP endpoint for Claude that bundles the
[HA Vibecode Agent](https://github.com/Coolver/home-assistant-vibecode-agent)
(admin access to Home Assistant, about 100 tools, git history with rollback)
and any other MCP servers you add, for example Obsidian. Built on
[agentgateway](https://agentgateway.dev) 1.7.0.

The gateway has no port on your network. It listens only inside Home Assistant,
on a random secret path. claude.ai reaches it through the
[Nabu Casa - Webhook Proxy for HA MCP](https://github.com/homeassistant-ai/ha-mcp),
which this add-on installs and configures for you.

## Setup

1. **HA Vibecode Agent:** add the repository
   `https://github.com/Coolver/home-assistant-vibecode-agent`, install and start
   **HA Vibecode Agent**, click **Open Web UI** and copy the **Agent Key**.
2. **This add-on:** add the repository
   `https://github.com/axelcypher/hassio-mcp-gateway`, install **MCP Gateway**,
   paste the Agent Key into **Configuration**, save, start. The log shows
   `HA Vibecode Agent reachable, Agent Key accepted`.
3. **Webhook Proxy:** the add-on now adds the repository of the Webhook Proxy,
   installs it, points it at the gateway and starts it (a minute or two). The
   first time, the log asks you to **restart Home Assistant**. Do that once.
4. **claude.ai:** after the restart, this add-on's log shows the
   **Address for claude.ai** (`https://….ui.nabu.casa/api/webhook/mcp_…`).
   In claude.ai: Settings > Connectors > Add custom connector, paste it, keep
   the sign-in settings Claude detects.

The address gives admin access to your Home Assistant. Treat it like a
password. For a second factor, enable `enable_oauth` with `oauth_mode: ha_auth`
in the Webhook Proxy (sign-in with your Home Assistant account, see its
documentation) and re-add the connector.

Nabu Casa remote control must be on (Settings > Home Assistant Cloud). If it is
off, the log says so.

## Options

| Option | Needed | Meaning |
| --- | --- | --- |
| `ha_agent_key` | yes | Agent Key from the HA Vibecode Agent's web UI |
| `servers` | no | Further MCP servers, see below |
| `ha_agent_url` | no | Defaults to `http://a22e6bb0-home-assistant-cursor-agent:8099`, the agent's internal address when its repository was added with the URL above |
| `setup_webhook_proxy` | no | On by default. Turn off if you manage the Webhook Proxy yourself |

## Further MCP servers

Each entry in `servers` adds one MCP server behind the same address. Its tools
appear as `<name>_…`. Restart the add-on after a change, then start a new chat
in Claude.

| Field | Meaning |
| --- | --- |
| `name` | lower case letters, digits, hyphens; becomes the tool prefix |
| `url` | MCP server over HTTP (Streamable HTTP; a URL ending in `/sse` uses SSE) |
| `token` | optional, sent as `Authorization: Bearer <token>` to `url` |
| `command` | instead of `url`: a local server started in the add-on, e.g. `npx -y <npm package>` (Node.js is included, Python is not) |
| `env` | optional for `command`: `KEY=VALUE;KEY2=VALUE2` |

Example in YAML mode of the Configuration tab:

```yaml
servers:
  - name: obsidian
    url: http://192.168.1.20:27123/mcp/
    token: <API key of the Obsidian plugin "Local REST API">
```

For Obsidian, enable **HTTP server** in the plugin "Local REST API" and bind it
to your LAN address. A server that is offline is skipped, the other tools keep
working. Claude can add servers itself, see
[CLAUDE-ADD-SERVER.md](https://github.com/axelcypher/hassio-mcp-gateway/blob/main/CLAUDE-ADD-SERVER.md).

## Why the add-on asks for Supervisor access

It needs the role `manager` only to add, install, configure and start the
Webhook Proxy. agentgateway and the MCP servers run without that access.

## Troubleshooting

| Log line or symptom | Fix |
| --- | --- |
| `Agent Key is missing` | paste the Agent Key, save, start |
| `rejects the Agent Key` | copy the key again from the agent's web UI |
| `HA Vibecode Agent not reachable` | start the agent; if it runs, read the hostname on its Info page and set `ha_agent_url` to `http://<hostname>:8099` |
| `Automatic Webhook Proxy setup did not work` | follow the manual steps printed below it: add `https://github.com/homeassistant-ai/ha-mcp`, install **Nabu Casa - Webhook Proxy for HA MCP** (not "(Dev)", not "Home Assistant MCP Server"), set `mcp_server_url` to the address between the dashed lines, start it, restart Home Assistant |
| `found no Nabu Casa address` | turn on remote control under Settings > Home Assistant Cloud, restart this add-on |
| `Skipped server …` | fix the entry named in the line (every entry needs a unique `name` and either `url` or `command`) |
| Webhook Proxy cannot reach the gateway | set the port in this add-on's Network tab to 3000 and use `http://<Home Assistant IP>:3000/private_…` (same path) as `mcp_server_url` |

The secret path stays the same across restarts and updates. Reinstalling the
add-on creates a new one, and with it a new address for claude.ai.
