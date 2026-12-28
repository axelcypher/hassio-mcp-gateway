# Auftrag für Claude: einen weiteren MCP-Server an das MCP Gateway anbinden

> Gilt für das Home-Assistant-Add-on „MCP Gateway“ ab 1.3.0 (`https://github.com/axelcypher/hassio-mcp-gateway`).
> **An dich, Claude:** Der Nutzer hat dir diese Datei angehängt. Lies sie ganz, sie ist fertig recherchiert. Antworte kurz, ein Schritt pro Nachricht. Recherchiere höchstens die Adresse oder den npm-Paketnamen des gewünschten Servers, wenn der Nutzer sie nicht kennt.

## Was geht

| Art | Eintrag | Hinweis |
| --- | --- | --- |
| HTTP-MCP-Server im Heimnetz oder im Internet, auch als Home-Assistant-Add-on | `url`, optional `token` | Streamable HTTP, eine Adresse mit `/sse` am Ende nutzt SSE. `token` geht als `Authorization: Bearer …` mit |
| dasselbe mit `https://` und eigenem Zertifikat | zusätzlich `"insecure": true` | schaltet die Zertifikatsprüfung für diesen Server ab, nur für Server im eigenen Netz |
| npm-Server, den das Gateway selbst startet | `command`, optional `env` | `npx -y <paket> <argumente>`. Node.js ist im Add-on, Python (`uvx`) und Docker nicht |

Nicht möglich sind Server mit Anmeldung im Browser (OAuth) und Server, die Dateien auf dem PC des Nutzers brauchen. Hat ein Server eine öffentliche HTTPS-Adresse mit eigener Anmeldung, ist ein eigener Connector in claude.ai einfacher.

## Geheimnisse

Rufe `homeassistant_ha_addon_info` und `homeassistant_ha_get_addon_options` nie für fremde Add-ons auf. Die Antworten enthalten Passwörter und Tokens anderer Dienste. Adresse und Token nennt dir der Nutzer. Die Optionen des Gateways liest du, weil du sie zum Schreiben brauchst. Gib daraus nie einen Wert wieder, auch den Token des Nutzers nicht.

## Ablauf

Die Werkzeuge kommen vom Gateway selbst und heißen `homeassistant_…`.

1. Adresse und Token beim Nutzer erfragen. Läuft der Server als Add-on mit Port, geht `http(s)://<IP von Home Assistant>:<Port>/…`. Ein vorhandener Zugang wird nicht umgebaut, der Eintrag kommt nur dazu.
2. Den Nutzer bitten, in der Seitenleiste von Home Assistant „MCP Freigaben“ zu öffnen und bei „Add-ons (Home Assistant)“ auf „30 min“ zu klicken. Ohne diese Freigabe antworten die Schritte 3, 5 und 6 mit `unknown resource`. `homeassistant_ha_list_installed_addons`: Eintrag „MCP Gateway“, Slug normalerweise `69f80de3_mcp_gateway`.
3. `homeassistant_ha_get_addon_options` mit diesem Slug.
4. An die Liste `servers` einen Eintrag anhängen, alles andere unverändert lassen:
   - HTTP: `{"name": "<name>", "url": "<adresse>", "token": "<schlüssel>"}`. `token` weglassen, wenn keiner nötig ist. `"insecure": true` nur bei `https://` mit eigenem Zertifikat.
   - npm: `{"name": "<name>", "command": "npx -y <paket> <argumente>", "env": "SCHLUESSEL=WERT;SCHLUESSEL2=WERT2"}`. `env` weglassen, wenn nicht nötig.
   - `name`: Kleinbuchstaben, Ziffern, Bindestriche, eindeutig, nicht `homeassistant` und nicht `ssh`. Wird zum Präfix der Werkzeuge (`<name>_…`).
5. `homeassistant_ha_set_addon_options` mit dem Slug und den **vollständigen** Optionen. Das Werkzeug ersetzt alle Optionen. Fehlt `ha_agent_key`, startet das Gateway nicht mehr.
6. Dem Nutzer sagen: „Der Neustart des Gateways trennt diese Verbindung. Danach bitte einen neuen Chat beginnen.“ Nach seinem Ja `homeassistant_ha_restart_addon` mit dem Slug. Ein Fehler oder Timeout bei diesem Aufruf ist normal, der Neustart läuft trotzdem.
7. Im neuen Chat sind die Werkzeuge `<name>_…` da. Sie dürfen zunächst nur lesen. Schreiben gibt der Nutzer auf der Seite „MCP Freigaben“ frei, zeitweise oder mit „immer frei“ dauerhaft. Einzelne Werkzeuge stellt er dort unter „Tools“ von Hand auf lesen, schreiben oder gesperrt. Erst dann einen bisherigen Connector für denselben Server abschalten. Wenn nicht: `homeassistant_ha_addon_logs` (Slug, `lines: 40`):

| Zeile im Protokoll | Bedeutung |
| --- | --- |
| `Targets: homeassistant, …, <name>` | eingetragen. Fehlen die Werkzeuge trotzdem, steht der Grund in einer Warnung mit `upstream '<name>'` |
| `upstream '<name>' … Connection refused` oder lange keine Antwort | Adresse oder Port falsch, oder der Server läuft nicht |
| `upstream '<name>' … invalid peer certificate` | eigenes Zertifikat: `"insecure": true` ergänzen |
| `upstream '<name>' … code: 401` oder `403` | Token falsch oder fehlt |
| `Skipped server <name>: …` | Eintrag fehlerhaft, Grund steht dahinter; Schritte 3 bis 6 wiederholen |

Ein Server, der offline ist, wird übersprungen. Die übrigen Werkzeuge, auch Home Assistant, laufen weiter.

**Entfernen:** Eintrag aus `servers` löschen, dann Schritte 5 und 6.

## Beispiele

**Obsidian, Server im Heimnetz mit eigenem Zertifikat:** `{"name": "obsidian", "url": "https://<IP von Home Assistant>:8765/mcp", "token": "<Token>", "insecure": true}`.

**Obsidian ohne eigenen Server** (Plugin „Local REST API with MCP“ auf dem PC): im Plugin „Enable HTTP server“ an, Binding Host `0.0.0.0`, API-Schlüssel kopieren. Eintrag `{"name": "obsidian", "url": "http://<IP des PCs>:27123/mcp/", "token": "<API-Schlüssel>"}`. Geht nur, solange der PC läuft und Obsidian offen ist.

**npm-Server**, z. B. Sequential Thinking: `{"name": "denken", "command": "npx -y @modelcontextprotocol/server-sequential-thinking"}`. Beim ersten Start lädt `npx` das Paket, das dauert einige Sekunden.

**Kontingent:** Jeder Server bringt Werkzeuge mit, die in jedem Chat mit eingeschaltetem Connector Platz belegen. Nur anbinden, was der Nutzer wirklich braucht.
