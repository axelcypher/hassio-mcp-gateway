# Auftrag für Claude: einen weiteren MCP-Server an das MCP Gateway anbinden

> Gilt für das Home-Assistant-Add-on „MCP Gateway“ ab 1.1.0 (`https://github.com/axelcypher/hassio-mcp-gateway`). Quelle: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md`
> Diese Datei ist fertig recherchiert. Antworte kurz, ein Schritt pro Nachricht. Recherchiere höchstens die Adresse oder den npm-Paketnamen des gewünschten Servers, wenn der Nutzer sie nicht kennt.

## Was geht

| Art | Eintrag | Hinweis |
| --- | --- | --- |
| MCP-Server als Home-Assistant-Add-on | `url` = `http://<hostname>:<Port>/mcp`, optional `token` | `hostname` und Port im Container aus `homeassistant_ha_addon_info` (Port: linke Seite unter `network`), Token meist in den Optionen des Add-ons |
| HTTP-MCP-Server (im Heimnetz oder im Internet) | `url`, optional `token` | Streamable HTTP; eine Adresse mit `/sse` am Ende nutzt SSE. `token` geht als `Authorization: Bearer …` mit |
| npm-Server, den das Gateway selbst startet | `command`, optional `env` | `npx -y <paket> <argumente>`. Node.js ist im Add-on, Python (`uvx`) und Docker nicht |

Nicht möglich: Server mit Anmeldung im Browser (OAuth), Server, die Dateien auf dem PC des Nutzers brauchen. Hat ein Server eine öffentliche HTTPS-Adresse mit eigener Anmeldung, ist ein eigener Connector in claude.ai einfacher.

## Ablauf

Die Werkzeuge kommen vom Gateway selbst und heißen `homeassistant_…`.

1. `homeassistant_ha_list_installed_addons`: Eintrag „MCP Gateway“, Slug normalerweise `69f80de3_mcp_gateway`.
2. `homeassistant_ha_get_addon_options` mit diesem Slug. Die Antwort enthält den Agent Key und Tokens: nie im Chat wiederholen.
3. An die Liste `servers` einen Eintrag anhängen. Alles andere unverändert lassen.
   - HTTP: `{"name": "<name>", "url": "<adresse>", "token": "<schlüssel>"}` (`token` weglassen, wenn keiner nötig ist)
   - npm: `{"name": "<name>", "command": "npx -y <paket> <argumente>", "env": "SCHLUESSEL=WERT;SCHLUESSEL2=WERT2"}` (`env` weglassen, wenn nicht nötig)
   - `name`: Kleinbuchstaben, Ziffern, Bindestriche, eindeutig, nicht `homeassistant`. Wird zum Präfix der Werkzeuge (`<name>_…`).
4. `homeassistant_ha_set_addon_options` mit dem Slug und den **vollständigen** Optionen. Das Werkzeug ersetzt alle Optionen; fehlt `ha_agent_key`, startet das Gateway nicht mehr.
5. Dem Nutzer sagen: „Der Neustart des Gateways trennt diese Verbindung. Danach bitte einen neuen Chat beginnen.“ Nach seinem Ja `homeassistant_ha_restart_addon` mit dem Slug. Ein Fehler oder Timeout bei diesem Aufruf ist normal, der Neustart läuft trotzdem.
6. Im neuen Chat sind die Werkzeuge `<name>_…` da. Wenn nicht: `homeassistant_ha_addon_logs` (Slug, `lines: 40`) und nach diesen Zeilen sehen:

| Zeile im Protokoll | Bedeutung |
| --- | --- |
| `Targets: homeassistant, …, <name>` | eingetragen; fehlen die Werkzeuge trotzdem, ist der Server nicht erreichbar (Adresse, Token, PC aus) oder der Connector in claude.ai muss einmal getrennt und neu verbunden werden |
| `Skipped server <name>: …` | Eintrag fehlerhaft, Grund steht dahinter; Schritte 2 bis 5 wiederholen |

Ein Server, der offline ist, wird übersprungen. Die übrigen Werkzeuge, auch Home Assistant, laufen weiter.

**Entfernen:** Eintrag aus `servers` löschen, dann Schritte 4 und 5.

## Beispiele

**Obsidian über CouchDB** (Self-hosted LiveSync, MCP-Server als Add-on): `homeassistant_ha_list_installed_addons` zeigt das MCP-Add-on, `homeassistant_ha_addon_info` den Hostnamen und Port, `homeassistant_ha_get_addon_options` den Token. Eintrag: `{"name": "obsidian", "url": "http://<hostname>:<Port>/mcp", "token": "<Token>"}`. Danach den bisherigen Obsidian-Connector in claude.ai abschalten. Meldet das MCP-Add-on `Forbidden: Host not allowed`, läuft es ohne Token: dort einen setzen und im Eintrag übernehmen.

**Obsidian ohne CouchDB** (Plugin „Local REST API with MCP“ auf dem PC): im Plugin „Enable HTTP server“ an, Binding Host `0.0.0.0`, API-Schlüssel kopieren; Eintrag `{"name": "obsidian", "url": "http://<IP des PCs>:27123/mcp/", "token": "<API-Schlüssel>"}`. Geht nur, solange der PC läuft und Obsidian offen ist.

**npm-Server**, z. B. Sequential Thinking: `{"name": "denken", "command": "npx -y @modelcontextprotocol/server-sequential-thinking"}`. Beim ersten Start lädt `npx` das Paket, das dauert einige Sekunden.

**Kontingent:** Jeder Server bringt Werkzeuge mit, die in jedem Chat mit eingeschaltetem Connector Platz belegen. Nur anbinden, was der Nutzer wirklich braucht.
