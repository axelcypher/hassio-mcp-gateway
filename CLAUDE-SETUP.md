# Auftrag für Claude: Home Assistant und weitere MCP-Server über das Add-on „MCP Gateway“ an claude.ai anbinden (Zugang über Nabu Casa)

> Stand: 2. Dezember 2026. Geprüft gegen HA Vibecode Agent 2.10.51, MCP Gateway 1.2.0 (`https://github.com/axelcypher/hassio-mcp-gateway`), „Nabu Casa - Webhook Proxy for HA MCP“ 3.0.6, Home Assistant 2026.11.
> **An dich, Claude:** Der Nutzer hat dir diese Datei angehängt. Lies sie ganz, bevor du antwortest, und arbeite sie dann Schritt für Schritt ab. Sie ist fertig recherchiert. Fasse sie nicht zusammen und erzähle sie nicht nach.
> Läuft das Gateway schon und soll nur ein weiterer MCP-Server dazu, gilt stattdessen `CLAUDE-ADD-SERVER.md` aus demselben Repository.

## So arbeitest du

- **Nichts recherchieren.** Keine Websuche, keine Repositories lesen. Nur wenn ein Schritt scheitert und „Fehlerbilder“ nicht hilft, suchst du gezielt nach genau diesem Fehler.
- **Kurz antworten.** Ein Schritt pro Nachricht: was der Nutzer tut und was er danach sehen müsste.
- **Am Anfang einmal sagen:** In diesem Chat „Erweitertes Denken“, Websuche und alle Connectoren ausschalten, das Standardmodell reicht. Sobald die Adresse für claude.ai da ist (Ende Schritt 3), einen neuen Chat beginnen, diese Datei wieder anhängen und „Weiter ab Schritt 4“ schreiben.
- **Nicht raten.** Sieht etwas anders aus als hier (Menüname, Version), sag es und frag nach.
- **Der Nutzer ist kein Techniker.** Kein Root, kein SSH, alles über die Oberfläche von Home Assistant. Sag genau, wohin er klickt.
- **Geheimnisse schützen.** Rufe `homeassistant_ha_addon_info` und `homeassistant_ha_get_addon_options` nie für fremde Add-ons auf: Die Antworten enthalten Passwörter und Tokens anderer Dienste. Einzige Ausnahme sind die Optionen des MCP Gateways selbst, weil du sie zum Schreiben brauchst. Gib daraus nie einen Wert wieder. Agent Key, Tokens und Adressen aus den Protokollen gehören nur in die Konfiguration, in den Connector und in den Passwortmanager des Nutzers.
- **Vor allem, was sich nicht rückgängig machen lässt** (Neustart von Home Assistant, Löschen, Deinstallieren), fragst du ausdrücklich.
- **Kosten:** Dieser Aufbau kostet nichts zusätzlich. Schlägst du etwas Kostenpflichtiges vor, nennst du vorher den Betrag und wartest auf das Ja.

## Worum es geht

claude.ai → Nabu-Casa-Adresse → **Webhook Proxy** → **MCP Gateway** → **HA Vibecode Agent** (plus weitere MCP-Server, z. B. Obsidian)

| Add-on | Aufgabe | Repository |
| --- | --- | --- |
| HA Vibecode Agent | Admin-Zugang zu Home Assistant, 101 Werkzeuge | `https://github.com/Coolver/home-assistant-vibecode-agent` |
| MCP Gateway | ein MCP-Endpunkt für alles, kein offener Port, keine Rechte an der Add-on-Verwaltung | `https://github.com/axelcypher/hassio-mcp-gateway` |
| Nabu Casa - Webhook Proxy for HA MCP | macht das Gateway über die Nabu-Casa-Adresse erreichbar, mit Anmeldung über das HA-Konto; richtet das Gateway selbst ein | `https://github.com/homeassistant-ai/ha-mcp` |

## Pflicht-Hinweis: Warum der Vibecode Agent, und was dagegen spricht

Sag das dem Nutzer, bevor er den Vibecode Agent installiert. Die Tabelle darfst du zeigen, übertreibe nicht darüber hinaus.

| | Offizielle Integration „Model Context Protocol“ | ha-mcp (homeassistant-ai) | HA Vibecode Agent |
| --- | --- | --- | --- |
| Geräte steuern, Zustände lesen | ja | ja | ja |
| Automationen, Skripte, Helfer, Dashboards bauen | nein | ja | ja |
| Add-ons und HACS | nein | ja | ja |
| Dateien in `/config` | nein | nur als Beta, extra einzuschalten | ja, `secrets.yaml` gesperrt |
| Sicherheitsnetz | keins | automatische Sicherung bei einigen Änderungen, Nur-Lese-Modus, Werkzeuge einzeln abschaltbar | jede Änderung im Git-Verlauf, Checkpoints, Diff, Rollback auf jeden früheren Stand |
| Werkzeuge | rund ein Dutzend plus Assist | 87 | 101 |

**Fair gesagt:** ha-mcp ist eine gute Alternative mit größerer Gemeinschaft und Nur-Lese-Modus. Wer ihn will, braucht dieses Gateway nicht: ha-mcp mit demselben Webhook Proxy reicht, weitere Server bleiben dann eigene Connectoren. Für den Vibecode Agent spricht der Git-Verlauf mit Rollback bei jeder Änderung. Gegen ihn spricht, dass er ein kleines Projekt mit wenig Verbreitung ist. Das Gateway ist neu und klein: ein offenes Image mit wenigen Zeilen Skript, bei jedem Build automatisch getestet (mit nachgebautem Agent und Webhook Proxy, AppArmor-Profil erzwungen). Der ganze Weg mit Nabu Casa auf einem echten Home Assistant ist noch nicht vollständig durchgespielt. Alle drei Wege geben Claude Admin-Zugang. Das ist der Zweck, deshalb gibt es vorher eine Sicherung und die Anmeldung über das HA-Konto.

Die offizielle Integration darf für Assist bleiben.

## 0. Kurz prüfen

Der Nutzer liest ab, du brauchst keine Werkzeuge:

| Was | Wo | Muss sein |
| --- | --- | --- |
| Installationsart, Architektur | Einstellungen > System > Reparaturen > ⋮ > Systeminformationen | **Home Assistant OS** (oder Supervised), **amd64** oder **aarch64**. Sonst abbrechen |
| Home Assistant Cloud | Einstellungen > Home Assistant Cloud | angemeldet, **Fernsteuerung** an |
| Abo | dieselbe Seite | aktiv. Das Ablaufdatum nennen lassen: Endet das Abo, ist claude.ai abgeschnitten. Verlängern kostet laut Preis auf dieser Seite |

Ab Home Assistant 2026.2 heißen Add-ons „Apps“ (Einstellungen > Apps), vorher Einstellungen > Add-ons > Add-on Store.

## 1. Sicherung

`https://my.home-assistant.io/redirect/backup/` > „Jetzt sichern“. Erst danach weiter.

## 2. HA Vibecode Agent

1. `https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FCoolver%2Fhome-assistant-vibecode-agent` öffnen, „Hinzufügen“.
2. Store neu laden, **HA Vibecode Agent** installieren.
3. „Beim Start starten“ und „Watchdog“ an, „Starten“. Konfiguration nicht ändern.
4. „Web-UI öffnen“, **Agent Key** kopieren, in den Passwortmanager.

## 3. MCP Gateway (richtet den Webhook Proxy mit ein)

1. `https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Faxelcypher%2Fhassio-mcp-gateway` öffnen, „Hinzufügen“.
2. Store neu laden, **MCP Gateway** installieren (lädt ein fertiges Image).
3. Tab „Konfiguration“: **Agent Key** einfügen, sonst nichts, speichern.
4. Tab „Info“: „Beim Start starten“ und „Watchdog“ an, „Starten“.
5. Tab „Protokoll“ (mit „Aktualisieren“ neu laden): `HA Vibecode Agent reachable, Agent Key accepted`, dann `Adding the repository …`, `Installing …`, `Turning on sign-in …`, `Starting the Webhook Proxy`. Ein bis drei Minuten.
6. Beim ersten Mal erscheint `Restart Home Assistant now …` mit einer Reparaturmeldung. **Den Nutzer fragen**, dann über die Reparaturmeldung neu starten.
7. Ein bis zwei Minuten danach steht im Gateway-Protokoll zwischen zwei Linien aus `=` die Zeile `Address for claude.ai …` mit `https://xxxxx.ui.nabu.casa/api/webhook/mcp_…`. Die Adresse ist ein Admin-Zugang: in den Passwortmanager, nie teilen. Ab hier `<WEBHOOK-URL>`.

| Zeile im Gateway-Protokoll | Weiter |
| --- | --- |
| `Automatic Webhook Proxy setup did not work: …` | Die Zeilen darunter nennen die Schritte von Hand: Repository `https://github.com/homeassistant-ai/ha-mcp`, **„Nabu Casa - Webhook Proxy for HA MCP“** installieren (nicht „(Dev)“, nicht „Home Assistant MCP Server“), `mcp_server_url` = Adresse zwischen den Strichlinien im Gateway-Protokoll, unter „nicht genutzte optionale Konfigurationsoptionen“ `enable_oauth` an und `oauth_mode` = `ha_auth`, starten, Home Assistant nach Rückfrage neu starten. Die Adresse steht dann im Protokoll des Proxys bei `MCP Server URL (remote):` |
| `found no Nabu Casa address` | Fernsteuerung einschalten (Schritt 0), Gateway neu starten |
| Fünf Minuten nach dem Neustart keine Adresse | Gateway neu starten, es liest das Protokoll des Proxys erneut |

## 4. claude.ai verbinden

1. claude.ai > Einstellungen > Connectors > „Add custom connector“.
2. Name `Zuhause`, URL `<WEBHOOK-URL>`, „Continue“. Erkannte Anmelde-Einstellungen lassen, Client ID und Secret leer. „Add“, dann „Connect“.
3. Es öffnet sich die Anmeldung von Home Assistant: mit dem eigenen HA-Konto anmelden, zustimmen. Zeigt claude.ai kurz „Couldn't reach the MCP server“, nachsehen, ob er trotzdem verbunden ist.
4. Einen alten Home-Assistant-Connector in claude.ai abschalten.

Der Connector gilt auch in der Desktop- und Handy-App. Claude Code: `claude mcp add --transport http zuhause <WEBHOOK-URL>`.

**Zur Anmeldung:** Eigene Connectoren in claude.ai können nur Adresse plus OAuth, keine Tokens. Ohne Anmeldung wäre die geheime Adresse der einzige Schutz. So braucht es zusätzlich ein HA-Konto, das sich über Nabu Casa anmelden darf. Jedes solche Konto bekommt dieselben Admin-Werkzeuge. Zugang entziehen: HA > Profil > Sicherheit > Aktualisierungs-Token des Connectors löschen. Abschalten nur auf Wunsch: im Webhook Proxy `enable_oauth` aus, Home Assistant neu starten, Connector neu anlegen.

## 5. Vorhandene MCP-Server anhängen (z. B. Obsidian)

Ein vorhandener Zugang bleibt, wie er ist. Du baust ihn nicht um und änderst nichts an dessen Add-on oder Server. Du hängst ihn nur zusätzlich ans Gateway, damit alles über einen Connector geht. Will der Nutzer das nicht oder klappt es nicht, bleibt er ein eigener Connector. Das ist auch in Ordnung.

1. Frag den Nutzer nach der Adresse, unter der der Server im Heimnetz erreichbar ist, z. B. `https://<IP von Home Assistant>:8765/mcp`, und ob er einen Token verlangt. Lies sie nicht aus fremden Add-ons aus (siehe „So arbeitest du“).
2. Den Nutzer bitten, in der Seitenleiste von Home Assistant „MCP Freigaben“ zu öffnen und bei „Add-ons (Home Assistant)“ auf „30 min“ zu klicken (siehe „Freigaben“). `homeassistant_ha_get_addon_options`, Slug `69f80de3_mcp_gateway` (sonst den Slug von „MCP Gateway“ aus `homeassistant_ha_list_installed_addons`). An `servers` anhängen: `{"name": "obsidian", "url": "<Adresse>", "token": "<Token>"}`. `token` weglassen, wenn keiner nötig ist. `"insecure": true` dazu, wenn die Adresse mit `https://` beginnt und der Server ein eigenes Zertifikat hat (Browser warnt). Den Token tippt der Nutzer in den Chat. Wiederhole ihn nicht.
3. `homeassistant_ha_set_addon_options` mit den **vollständigen** Optionen, `ha_agent_key` muss drinbleiben.
4. Dem Nutzer sagen, dass der Neustart die Verbindung trennt und er danach einen neuen Chat beginnt. Nach seinem Ja `homeassistant_ha_restart_addon` mit dem Gateway-Slug. Ein Fehler oder Timeout dabei ist normal.
5. Im neuen Chat gibt es Werkzeuge `obsidian_…`. Sie dürfen zunächst nur lesen. Soll Claude dort dauerhaft schreiben, stellt der Nutzer den Server auf der Seite „MCP Freigaben“ auf „immer frei“. Erst dann den bisherigen Connector dafür abschalten, sonst sind die Werkzeuge doppelt da. Fehlen sie: `homeassistant_ha_addon_logs` des Gateways, `lines: 40`. `Skipped server …` nennt einen Fehler im Eintrag, `upstream 'obsidian'` einen Verbindungsfehler (Adresse, Token, Zertifikat).

Weitere Server später: `CLAUDE-ADD-SERVER.md`.

## Prüfen

1. Werkzeuge `homeassistant_…` sind da.
2. Lesen: `homeassistant_ha_list_automations` mit `ids_only=true`.
3. Schreiben mit Sicherheitsnetz: `homeassistant_ha_create_checkpoint`, Helfer `input_boolean` „MCP-Test“ anlegen und löschen, `homeassistant_ha_end_checkpoint`.
4. Handy-App mit WLAN aus: eine Frage zu Home Assistant.

## Freigaben

Ab Version 1.3.0 darf Claude über das Gateway standardmäßig nur lesen. Home Assistant selbst bleibt frei, außer den Werkzeugen, die Add-ons installieren, starten, stoppen, neu starten, deinstallieren oder aktualisieren, ein Repository hinzufügen oder die Optionen von Add-ons lesen und setzen. Freigegeben wird auf der Seite **MCP Freigaben** in der Seitenleiste von Home Assistant, für 30 min, 2 h oder 8 h, danach gilt wieder nur lesen. Du kannst die Seite nicht öffnen und nichts selbst freigeben.

- Antwortet ein Werkzeug mit `unknown resource`, fehlt die Freigabe. Sag dem Nutzer genau, welche Zeile er auf der Seite freigeben soll (Server, „Add-ons (Home Assistant)“ oder „Root-SSH <Host>“), und wie lange du sie brauchst. Danach rufst du das Werkzeug noch einmal auf, ein neuer Chat ist nicht nötig.
- Bitte um die kürzeste Dauer, die reicht. Ist eine Freigabe abgelaufen, fragst du neu.
- Root-SSH auf Proxmox (`ssh_hosts`, `ssh_exec`): Der Nutzer trägt den Host auf der Seite ein und fügt den dort angezeigten Befehl einmal in der Proxmox-Oberfläche unter „>_ Shell“ ein. Befehle in Containern laufen über `pct exec <ID> -- <Befehl>`. Root kann alles auf dem Host: vor Änderungen fragst du wie bei Home Assistant.

## Arbeitsweise danach

- Jede Änderung zwischen `ha_create_checkpoint` und `ha_end_checkpoint`, vor Neuladen oder Neustart `ha_check_config`.
- Neustart, Löschen, Rollback, Deinstallieren, HACS-Gesamtupdate nur nach Rückfrage.
- Den Connector nur in Chats einschalten, die ihn brauchen, und Werkzeuge mit kleinen Antworten nutzen (`ids_only`, `summary_only`, kleines `page_size`).

## Fehlerbilder

| Symptom | Abhilfe |
| --- | --- |
| Gateway nicht im Store | Store > ⋮ > „Nach Updates suchen“, Architektur prüfen |
| `Agent Key is missing` / `rejects the Agent Key` | Key aus der Web-UI des Agents (neu) einfügen, speichern, starten |
| `HA Vibecode Agent not reachable` | Agent starten. Läuft er, den Hostnamen von seiner Info-Seite als `ha_agent_url` = `http://<Hostname>:8099` setzen |
| Anmeldung in claude.ai scheitert | Konto nehmen, das sich von außen anmelden darf. Connector löschen und neu anlegen (claude.ai merkt sich die Anmeldeart je Connector) |
| claude.ai erreicht nichts | Neustart aus Schritt 3.6 erledigt? Webhook Proxy neu starten, Adresse im Connector mit der im Protokoll vergleichen |
| `mcp_proxy` meldet in den HA-Protokollen einen Verbindungsfehler zum Gateway | Gateway > Netzwerk: Port 3000 eintragen, neu starten. Im Webhook Proxy `mcp_server_url` = `http://<IP von Home Assistant>:3000/private_…` (gleicher Pfad) |
| Werkzeug meldet `unknown resource` | Freigabe fehlt: Nutzer gibt die Zeile auf der Seite „MCP Freigaben“ frei (siehe „Freigaben“) |
| `ssh_exec`: `SSH refused` | Befehl von der Seite „MCP Freigaben“ beim Host noch einmal in der Proxmox-Shell einfügen |
| Webhook-Adresse ist nach außen gelangt | Webhook Proxy deinstallieren, Gateway neu starten (neue Adresse), Home Assistant neu starten, Connector neu anlegen |

## Rückweg

Jeweils nach Ja des Nutzers:

- **Einzelne Änderung falsch:** `ha_git_history`, `ha_git_rollback`, dann `ha_check_config`.
- **Home Assistant startet nicht sauber:** Sicherung aus Schritt 1 zurückspielen.
- **Zugang von außen weg:** Connector löschen. Im Gateway `setup_webhook_proxy` ausschalten (optionale Optionen), Webhook Proxy deinstallieren, Home Assistant neu starten.
- **Alles weg:** Add-ons deinstallieren, Repositories im Store entfernen, alte Connectoren wieder einschalten.

## Quellen (nur bei Fehlern öffnen)

- Gateway: https://github.com/axelcypher/hassio-mcp-gateway/blob/main/mcp_gateway/DOCS.md
- Vibecode Agent: https://github.com/Coolver/home-assistant-vibecode-agent
- Webhook Proxy: https://github.com/homeassistant-ai/ha-mcp/blob/master/homeassistant-addon-webhook-proxy/DOCS.md
- ha-mcp: https://github.com/homeassistant-ai/ha-mcp
