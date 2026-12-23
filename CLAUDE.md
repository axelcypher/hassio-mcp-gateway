# Hinweise für Claude

## Jemand möchte eingerichtet werden

Bittet dich ein Nutzer, Home Assistant und weitere MCP-Server (z. B. Obsidian) mit Claude zu verbinden, folge `CLAUDE-SETUP.md` in diesem Repository (Rohfassung: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-SETUP.md`). Sie ist fertig recherchiert, recherchiere nichts zusätzlich.

Läuft das Gateway schon und soll ein weiterer MCP-Server dazu, folge `CLAUDE-ADD-SERVER.md` (Rohfassung: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md`).

## Arbeit am Add-on selbst

- Add-on in `mcp_gateway/`: `config.yaml` (Optionen, Version, Image; kein `hassio_api`), `apparmor.txt` (eigenes Profil), `Dockerfile`, `run.sh` (baut die agentgateway-Konfiguration aus den Optionen samt `servers`), `check-agent.mjs`, `switch.mjs` (Freigaben: Seite „MCP Freigaben“ über Ingress, rendert die `mcpAuthorization`-Regeln aus `/data/base.json` nach `/data/agentgateway.yaml`, Katalog über den Listener 3001, SSH-Zertifizierungsstelle), `ssh-mcp.mjs` (stdio-Ziel `ssh`), `setup-proxy.mjs` (richtet den Webhook Proxy über die Add-on-API des HA Vibecode Agents mit dem Agent Key ein, schaltet OAuth `ha_auth` ein, wenn `enable_oauth` dort nicht gesetzt ist), `DOCS.md`, `translations/`.
- Freigaben und Einstellungen liegen in `/data/switch.json`, nie in den Optionen: Claude kann die Optionen des Gateways mit `ha_set_addon_options` schreiben. Die Seite antwortet nur 172.30.32.2 (Ingress-Proxy des Supervisors); `MCP_SWITCH_ALLOW` setzt nur der Smoke-Test.
- Sicherheitsbewertung 8 halten: kein `hassio_api`/`hassio_role`, kein fest gemappter Port, AppArmor-Profil. Braucht ein neues Feature mehr Rechte, erst das Profil erweitern und im Smoke-Test belegen.
- Jede Änderung am Image braucht eine höhere `version` in `mcp_gateway/config.yaml` und einen Eintrag in `mcp_gateway/CHANGELOG.md`. CI (`.github/workflows/build.yaml`) baut amd64 und aarch64, testet mit `.github/smoke-test.sh` (Attrappen `mock-agent.py` mit nachgebauter Add-on-API und `mock-mcp.py` als HTTPS-Server mit eigenem Zertifikat; AppArmor-Profil erzwungen, jede Verweigerung lässt den Test scheitern) und veröffentlicht nur neue Versionen nach GHCR.
- Tests ohne Docker: `node --test tests/*.test.mjs` (Linux, Node ab 20, `jq`, `ssh-keygen`; 10 Sekunden). Bekannte Fehler stehen darin als `bug("HG-3", …)` und müssen scheitern; ist einer behoben, meldet der Lauf das, dann `test(…)` daraus machen.
- agentgateway 1.7.0: bei `backendTLS` nur `insecure: true` setzen. Mit `insecureHost` zusätzlich prüft es das Zertifikat wieder (lokal getestet).
- agentgateway ist auf 1.7.0 festgelegt; ab 1.8 gilt ein anderes Konfigurationsformat. `HA_MCP_VERSION` im Dockerfile folgt der Angabe „Pair with MCP client …“ im Changelog des HA Vibecode Agents.
- Einrichtung für Nutzer so knapp wie möglich halten: nur der Agent Key ist Pflicht.
- Ändert sich etwas, das Nutzer sehen (Optionen, Protokollzeilen, Schritte), `CLAUDE-SETUP.md`, `CLAUDE-ADD-SERVER.md`, `DOCS.md` und `README.md` im selben Commit nachziehen. Die beiden Anleitungen bekommen Nutzer als Dateianhang, sie sollen kurz bleiben.
