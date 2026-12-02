# Changelog

## 1.1.0

- Sets up the Nabu Casa - Webhook Proxy for HA MCP by itself (repository, install, `mcp_server_url`, start) and shows the address for claude.ai in the log. Falls back to printing the manual steps. Needs the Supervisor role `manager`; agentgateway runs without the token.
- New option `servers` for any number of further MCP servers (`url` with optional `token`, or `command` with optional `env`). Replaces `obsidian_url` and `obsidian_token`.
- Persistent session key, so agentgateway no longer writes into its config file.

## 1.0.0

- First release: agentgateway 1.7.0 with the MCP client of the HA Vibecode Agent 3.2.32, optional Obsidian target, secret path for the Webhook Proxy, start-up check of the agent and its key.
