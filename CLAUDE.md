# Hinweise für Claude

## Jemand möchte eingerichtet werden

Bittet dich ein Nutzer, Home Assistant und Obsidian mit Claude zu verbinden, folge `CLAUDE-SETUP.md` in diesem Repository (Rohfassung: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-SETUP.md`). Sie ist fertig recherchiert, recherchiere nichts zusätzlich.

Läuft das Gateway schon und soll ein weiterer MCP-Server dazu, folge `CLAUDE-ADD-SERVER.md` (Rohfassung: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md`).

## Arbeit am Add-on selbst

- Add-on in `mcp_gateway/`: `config.yaml` (Optionen, Version, Image), `Dockerfile`, `run.sh` (baut die agentgateway-Konfiguration aus den Optionen samt `servers`), `check-agent.mjs`, `setup-proxy.mjs` (richtet den Webhook Proxy über die Supervisor-API ein; nur dieses Skript bekommt den Supervisor-Token), `DOCS.md`, `translations/`.
- Jede Änderung am Image braucht eine höhere `version` in `mcp_gateway/config.yaml` und einen Eintrag in `mcp_gateway/CHANGELOG.md`. CI (`.github/workflows/build.yaml`) baut amd64 und aarch64, testet mit `.github/smoke-test.sh` (Attrappen `mock-agent.py` und `mock-supervisor.py`) und veröffentlicht nur neue Versionen nach GHCR.
- agentgateway ist auf 1.7.0 festgelegt; ab 1.8 gilt ein anderes Konfigurationsformat. `HA_MCP_VERSION` im Dockerfile folgt der Angabe „Pair with MCP client …“ im Changelog des HA Vibecode Agents.
- Einrichtung für Nutzer so knapp wie möglich halten: nur der Agent Key ist Pflicht.
- Ändert sich etwas, das Nutzer sehen (Optionen, Protokollzeilen, Schritte), `CLAUDE-SETUP.md`, `CLAUDE-ADD-SERVER.md`, `DOCS.md` und `README.md` im selben Commit nachziehen.
