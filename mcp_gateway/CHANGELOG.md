# Changelog

## [1.2.1] - 2026-12-03

- Fertiges Multi-Arch-Image `ghcr.io/axelcypher/hassio-mcp-gateway` (amd64, aarch64) statt Build auf dem Home-Assistant-Host; Updates laden nur noch das Image.
- CI über den zentralen Standard der HA-Add-ons (ci-workflows `ha-addon.yml`): Add-on-Linter, hadolint, Smoke-Test, Release per Tag.
- `build.yaml` entfällt; `boot` und `startup` mit Standardwerten aus `config.yaml` entfernt.

## [1.2.0]
- No Supervisor access any more: the Webhook Proxy is set up through the add-on API of the HA Vibecode Agent (Agent Key). Own AppArmor profile. Security rating 8 instead of 6.
- Turns on sign-in with a Home Assistant account in the Webhook Proxy (`enable_oauth`, `oauth_mode: ha_auth`) unless `enable_oauth` is already set there. An existing connector in claude.ai has to be deleted and added again once.
- New field `insecure` for entries in `servers`: accepts self-signed certificates of an `https://` server.
- agentgateway's admin, stats and readiness ports listen on localhost only.
- Smoke test: AppArmor enforced, HTTPS server with self-signed certificate, npm server via `npx`, sign-in options of the proxy.

## [1.1.0]
- Sets up the Nabu Casa - Webhook Proxy for HA MCP by itself (repository, install, `mcp_server_url`, start) and shows the address for claude.ai in the log. Falls back to printing the manual steps. Needs the Supervisor role `manager`; agentgateway runs without the token.
- New option `servers` for any number of further MCP servers (`url` with optional `token`, or `command` with optional `env`). Replaces `obsidian_url` and `obsidian_token`.
- Persistent session key, so agentgateway no longer writes into its config file.

## [1.0.0]
- First release: agentgateway 1.7.0 with the MCP client of the HA Vibecode Agent 3.2.32, optional Obsidian target, secret path for the Webhook Proxy, start-up check of the agent and its key.
