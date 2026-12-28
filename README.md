# MCP Gateway for Claude (Home Assistant add-on)

[![Build](https://github.com/axelcypher/hassio-mcp-gateway/actions/workflows/build.yaml/badge.svg)](https://github.com/axelcypher/hassio-mcp-gateway/actions/workflows/build.yaml)

A Home Assistant add-on that gives Claude one MCP endpoint for

- **Home Assistant**, through the [HA Vibecode Agent](https://github.com/Coolver/home-assistant-vibecode-agent): automations, scripts, helpers, dashboards, files, add-ons and HACS, with a git history and rollback for every change, and
- **any other MCP servers** you add, for example Obsidian. Claude can add them for you.
- **root on a Proxmox host**, for single commands, also inside containers (`pct exec`).

By default Claude may only read from the servers you add. Home Assistant itself (devices, automations, files, restart) is always open for changes, except for the add-on tools. On the page **MCP Freigaben** in the Home Assistant sidebar you open writing, the add-on tools or root SSH for 30 min, 2 h or 8 h; then it is back to reading by itself. Root SSH uses a certificate that the add-on issues for exactly that time.

The add-on sets up the [Nabu Casa - Webhook Proxy for HA MCP](https://github.com/homeassistant-ai/ha-mcp) by itself, so claude.ai reaches it over your existing Home Assistant Cloud address, with sign-in through your Home Assistant account. No domain, no port forwarding. The only thing you enter is the Agent Key.

## Set up with Claude

Download [CLAUDE-SETUP.md](https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-SETUP.md) (right click > save), attach the file to a new Claude chat (claude.ai or the app) and write the sentence below. Claude then walks you through everything. Attach the file instead of pasting the link: a link is often only summarized. The guide is in German.

```
Richte mir bitte Home Assistant und meine MCP-Server nach der angehängten Anleitung mit Claude ein.
```

Once it runs, Claude can add further MCP servers to the gateway. Attach [CLAUDE-ADD-SERVER.md](https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md) and write:

```
Binde diesen MCP-Server nach der angehängten Anleitung an mein Gateway an: <Name oder Link>
```

## Install

[![Add repository](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Faxelcypher%2Fhassio-mcp-gateway)

Or add `https://github.com/axelcypher/hassio-mcp-gateway` under Settings > Apps > Store > ⋮ > Repositories. Setup steps are in the add-on's [documentation](mcp_gateway/DOCS.md).

Requirements: Home Assistant OS (or Supervised) on amd64 or aarch64.

## How it is built

- [agentgateway](https://agentgateway.dev) 1.7.0 serves one MCP endpoint on a random secret path, no port on your network.
- The MCP client of the HA Vibecode Agent ([`@coolver/home-assistant-mcp`](https://www.npmjs.com/package/@coolver/home-assistant-mcp)) runs inside as a stdio target; further servers from the option `servers` are added next to it. If one is offline, the others keep working.
- A small service renders the gateway's authorization rules from the grants; the end of a grant is part of the rule. It serves the page "MCP Freigaben" through Ingress and is the SSH certificate authority for the tools `ssh_hosts` and `ssh_exec`.
- At start, a small script uses the add-on API of the HA Vibecode Agent to add, install, configure and start the Webhook Proxy, then prints the address for claude.ai. The add-on itself has no Supervisor access and runs under its own AppArmor profile (security rating 8).
- Images for amd64 and aarch64 are built and smoke-tested by GitHub Actions (AppArmor profile enforced) and published to GHCR.

## License

MIT
