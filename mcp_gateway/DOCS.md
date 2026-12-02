# MCP Gateway

One MCP endpoint for Claude that bundles the
[HA Vibecode Agent](https://github.com/Coolver/home-assistant-vibecode-agent)
(admin access to Home Assistant, about 100 tools, git history with rollback)
and any other MCP servers you add, for example Obsidian. Built on
[agentgateway](https://agentgateway.dev) 1.7.0.

The gateway has no port on your network. It listens only inside Home Assistant,
on a random secret path. claude.ai reaches it through the
[Nabu Casa - Webhook Proxy for HA MCP](https://github.com/homeassistant-ai/ha-mcp),
which this add-on installs and configures for you, with sign-in through your
Home Assistant account. The add-on itself has no Supervisor access and runs
under its own AppArmor profile.

## Setup

1. **HA Vibecode Agent:** add the repository
   `https://github.com/Coolver/home-assistant-vibecode-agent`, install and start
   **HA Vibecode Agent**, click **Open Web UI** and copy the **Agent Key**.
2. **This add-on:** add the repository
   `https://github.com/axelcypher/hassio-mcp-gateway`, install **MCP Gateway**,
   paste the Agent Key into **Configuration**, save, start. The log shows
   `HA Vibecode Agent reachable, Agent Key accepted`.
3. **Webhook Proxy:** through the HA Vibecode Agent (with the Agent Key) the
   add-on now adds the repository of the Webhook Proxy, installs it, points it
   at the gateway, turns on sign-in with a Home Assistant account
   (`enable_oauth: true`, `oauth_mode: ha_auth`, unless you set `enable_oauth`
   yourself) and starts it (a minute or two). The first time, the log asks you
   to **restart Home Assistant**. Do that once.
4. **claude.ai:** after the restart, this add-on's log shows the
   **Address for claude.ai** (`https://….ui.nabu.casa/api/webhook/mcp_…`).
   In claude.ai: Settings > Connectors > Add custom connector, paste it, keep
   the sign-in settings Claude detects, leave Client ID and Secret empty, then
   sign in with your Home Assistant account.

claude.ai connectors take only a URL and OAuth, no tokens. With the sign-in, a
leaked address alone is not enough: every new connection needs a Home Assistant
account that may sign in remotely. Every such account gets the same admin tools.
To revoke a connection, delete its refresh token under Profile > Security. To
turn the sign-in off, set `enable_oauth` to off in the Webhook Proxy, restart
Home Assistant and add the connector again. Treat the address like a password
either way.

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
| `insecure` | optional, for an `https://` URL with a self-signed certificate: skips the certificate check for this server. Only for servers in your own network |
| `command` | instead of `url`: a local server started in the add-on, e.g. `npx -y <npm package>` (Node.js is included, Python is not) |
| `env` | optional for `command`: `KEY=VALUE;KEY2=VALUE2` |

Example in YAML mode of the Configuration tab:

```yaml
servers:
  - name: obsidian
    url: https://<Home Assistant IP>:8765/mcp
    token: <its token>
    insecure: true
```

A server that runs as an add-on is reached by its hostname (shown on its Info
page) and the port inside its container, or by the Home Assistant IP and the
port it maps on the host. A server that is offline is skipped, the other tools
keep working. Claude can add servers itself, see
[CLAUDE-ADD-SERVER.md](https://github.com/axelcypher/hassio-mcp-gateway/blob/main/CLAUDE-ADD-SERVER.md).

## Security

- No Supervisor access (no `hassio_api`). The Webhook Proxy is set up through
  the add-on API of the HA Vibecode Agent, which already has admin access and
  is called with the Agent Key.
- Own AppArmor profile: no raw sockets, mounts, ptrace or system capabilities;
  writes only to `/data`, `/tmp` and `/root` (npm cache for `npx`). CI runs the
  smoke test with the profile enforced.
- No mapped port by default, so Home Assistant shows the highest rating an
  unsigned add-on can get (8).
- agentgateway's admin, stats and readiness ports listen on localhost only.

## Troubleshooting

| Log line or symptom | Fix |
| --- | --- |
| `Agent Key is missing` | paste the Agent Key, save, start |
| `rejects the Agent Key` | copy the key again from the agent's web UI |
| `HA Vibecode Agent not reachable` | start the agent; if it runs, read the hostname on its Info page and set `ha_agent_url` to `http://<hostname>:8099` |
| `Automatic Webhook Proxy setup did not work` | follow the manual steps printed below it: add `https://github.com/homeassistant-ai/ha-mcp`, install **Nabu Casa - Webhook Proxy for HA MCP** (not "(Dev)", not "Home Assistant MCP Server"), set `mcp_server_url` to the address between the dashed lines, under the unused optional options turn on `enable_oauth` with `oauth_mode` `ha_auth`, start it, restart Home Assistant |
| `found no Nabu Casa address` | turn on remote control under Settings > Home Assistant Cloud, restart this add-on |
| `Skipped server …` | fix the entry named in the line (every entry needs a unique `name` and either `url` or `command`) |
| `upstream '<name>' … invalid peer certificate` | the server has a self-signed certificate: add `insecure: true` to its entry |
| `upstream '<name>' … code: 401` | token of that server wrong or missing |
| Sign-in in claude.ai fails | use an account that may sign in remotely; delete and add the connector again (claude.ai keeps the sign-in mode per connector) |
| Webhook Proxy cannot reach the gateway | set the port in this add-on's Network tab to 3000 and use `http://<Home Assistant IP>:3000/private_…` (same path) as `mcp_server_url` |

The secret path stays the same across restarts and updates. Reinstalling the
add-on creates a new one, and with it a new address for claude.ai.
