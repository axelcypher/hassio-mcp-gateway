# Changelog

## [1.3.1]

- Werkzeuge ohne `readOnlyHint` gelten als schreibend, wenn der Server sie als zerstörend markiert oder ein Schreibverb im Namen steht (`delete_history`, `update_config`, `find_and_replace`). Bisher zählte nur, ob der Name nach Lesen aussieht. Einzelne Lesewerkzeuge wie `get_update_status` stellt man bei Bedarf auf der Seite auf „lesen“.
- „Gesperrt“ gilt auch bei Servern, die auf „immer frei“ stehen; ihre Werkzeugliste bleibt auf der Seite sichtbar.
- Die Freigabe „Add-ons (Home Assistant)“ umfasst jetzt auch das Lesen der Add-on-Optionen (`ha_get_addon_options`, `ha_addon_info`, darin stehen Passwörter und Tokens) sowie `ha_install_addon`, `ha_start_addon` und `ha_add_repository`. Bisher ging das immer.
- Ein Server, der beim Einlesen der Werkzeugliste kurz weg war (z. B. Obsidian auf einem ausgeschalteten PC), darf danach weiter lesen. Bisher antworteten seine Lesewerkzeuge bis zu eine Stunde mit `unknown resource`.
- `ssh_exec`: Ein Befehl endet nach seinem Zeitlimit jetzt auch auf dem Host (`timeout`), spätestens mit der Freigabe. Bisher lief er dort als root weiter, obwohl die Antwort „stopped“ sagte.
- Seite, README und Doku sagen jetzt deutlich, dass Claude Home Assistant selbst (Geräte, Automationen, Dateien, Neustart) immer ändern darf; gesperrt sind dort nur die Add-on-Werkzeuge. Am Verhalten ändert sich nichts.

## [1.3.0] - 2026-12-16

- Freigaben: Claude darf standardmäßig nur lesen. Neue Seite „MCP Freigaben“ in der Seitenleiste (Ingress, nur Admins): Schreiben je Server, die Add-on-Werkzeuge von Home Assistant (Optionen setzen, stoppen, neu starten, deinstallieren, aktualisieren) und Root-SSH je Host für 30 min, 2 h oder 8 h, danach automatisch wieder nur lesen. Die Endzeit steht in der Regel des Gateways. Server lassen sich auf „immer frei“ stellen, einzelne Tools von Hand auf lesen, schreiben oder gesperrt. Protokoll jeder Freigabe auf der Seite.
- **Achtung beim Update:** Weitere Server aus `servers` dürfen danach nur noch lesen, bis sie freigegeben oder auf „immer frei“ gestellt sind. Ein neuer Server braucht vorher die Freigabe „Add-ons (Home Assistant)“.
- Root-SSH auf Proxmox: Das Add-on ist eine SSH-Zertifizierungsstelle; je Freigabe ein neuer Schlüssel mit Zertifikat bis zum Ende der Freigabe (Principal `mcp-<host>`), danach gelöscht. Neue Werkzeuge `ssh_hosts` und `ssh_exec`; der Einrichtungsbefehl für den Host steht auf der Seite. Der Name `ssh` ist für Einträge in `servers` vergeben.
- Zertifizierungsstelle und laufende Schlüssel nicht in Backups (`backup_exclude`).
- Smoke-Test: Freigaben, Sperren, Einordnung von Hand und Root-SSH gegen einen sshd mit dem Einrichtungsbefehl der Seite.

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
