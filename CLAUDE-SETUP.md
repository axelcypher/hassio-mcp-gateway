# Auftrag für Claude: Home Assistant (HA Vibecode Agent) und Obsidian über ein MCP-Gateway-Add-on an claude.ai anbinden, Zugang über Nabu Casa

> Stand: 2. Dezember 2026. Geprüft gegen: HA Vibecode Agent 2.10.51, Add-on „MCP Gateway“ 1.1.0 (`https://github.com/axelcypher/hassio-mcp-gateway`, enthält agentgateway 1.7.0 und den MCP-Client des Vibecode Agents 3.2.32, richtet den Webhook Proxy selbst ein), „Nabu Casa - Webhook Proxy for HA MCP“ 3.0.6, Home Assistant 2026.11, Home-Assistant-Integration „Model Context Protocol“ (Doku Dezember 2026).
> Das Gateway-Image wird bei jedem Build automatisch gegen einen nachgebauten Vibecode Agent und Supervisor getestet. Auf einem echten Home Assistant mit Nabu Casa ist der ganze Weg noch nicht durchgespielt. Klemmt etwas, zuerst die Tabelle „Fehlerbilder“.
> Diese Datei ist ein Arbeitsauftrag an dich, Claude. Hat dir der Nutzer diesen Link gegeben, richtest du ihn danach ein. Sie ist fertig recherchiert. Lies sie einmal ganz, dann arbeite sie Schritt für Schritt ab. Quelle: `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-SETUP.md`
> Läuft das Gateway schon und soll nur ein weiterer MCP-Server dazu: nicht diese Datei, sondern `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md`.

## So arbeitest du (Kontingent sparen)

Dein Nutzer hat ein Pro-Kontingent. Jede Nachricht, jede Suche und jede lange Antwort verbraucht davon. Deshalb:

- **Nichts recherchieren.** Keine Websuche, keine Doku, keine Repositories lesen. Alles Nötige steht hier. Nur wenn ein Schritt scheitert **und** die Tabelle „Fehlerbilder“ nicht hilft, suchst du gezielt nach genau diesem Fehler.
- **Kurz antworten.** Ein Schritt pro Nachricht: was der Nutzer jetzt tut, was er danach sehen müsste. Keine Einleitung, keine Zusammenfassung, keine Alternativen, diese Anleitung nicht nacherzählen.
- **Logs knapp halten.** Lass dir nur die Zeilen schicken, die in den Schritten genannt sind, nicht das ganze Protokoll.
- **Sag dem Nutzer am Anfang einmal:** In diesem Chat „Erweitertes Denken“ und die Websuche ausschalten und alle Connectoren abschalten; das Standardmodell reicht, größere Modelle verbrauchen das Kontingent schneller. Sobald die Adresse für claude.ai da ist (Ende von Schritt 3, notfalls Schritt 4), einen neuen Chat beginnen, den Link zu dieser Anleitung wieder einfügen und „Weiter ab Schritt 5“ schreiben; lange Chats kosten bei jeder Nachricht mehr.
- **Nicht raten.** Sieht etwas anders aus als hier beschrieben (Menüname, Versionsnummer), sag dem Nutzer, was anders ist, und frag nach, statt zu suchen.
- **Der Nutzer ist kein Techniker.** Kein Root- oder SSH-Zugang, und er soll keinen einrichten. Alles läuft über die Oberfläche von Home Assistant. Sag genau, wohin er klickt.
- **Geheimnisse** (Agent Key, die Adressen aus den Protokollen) gehören nur in die Add-on-Konfiguration, in die Connector-Einstellung von Claude und in seinen Passwortmanager. Nie in einen Screenshot, nie in einen Chat mit anderen.
- **Vor allem, was sich nicht rückgängig machen lässt** (Neustart von Home Assistant, Löschen, Deinstallieren), fragst du ausdrücklich.
- **Kosten:** Für diesen Aufbau fällt nichts an. Schlägst du je etwas Kostenpflichtiges vor, nennst du vorher den Betrag und wartest auf sein Ja.

## Worum es geht

Der Nutzer hat Home Assistant mit Home Assistant Cloud (Nabu Casa) und Obsidian. Obsidian synchronisiert über Self-hosted LiveSync mit einer CouchDB, die als Add-on in Home Assistant läuft, und daneben läuft schon ein MCP-Server für diese Datenbank. Claude hängt heute an der schwachen offiziellen MCP-Integration. Danach:

claude.ai → Nabu-Casa-Adresse (Webhook) → **Webhook Proxy** → **MCP Gateway** → **HA Vibecode Agent** (und weitere MCP-Server, z. B. Obsidian)

Drei fertige Add-ons, nichts selbst bauen. Der Nutzer installiert zwei, das dritte richtet das Gateway selbst ein:

| Add-on | Aufgabe | Repository |
| --- | --- | --- |
| HA Vibecode Agent | Admin-Zugang zu Home Assistant, rund 100 Werkzeuge | `https://github.com/Coolver/home-assistant-vibecode-agent` |
| MCP Gateway | ein MCP-Endpunkt für Claude, ohne Port im Heimnetz | `https://github.com/axelcypher/hassio-mcp-gateway` |
| Nabu Casa - Webhook Proxy for HA MCP | macht das Gateway über die Nabu-Casa-Adresse erreichbar; installiert und eingerichtet vom Gateway | `https://github.com/homeassistant-ai/ha-mcp` |

## Pflicht-Hinweis an den Nutzer: Warum der Vibecode Agent

Sag dem Nutzer das ausdrücklich, spätestens bevor er den Vibecode Agent installiert. Die Tabelle darfst du zeigen. Sie ist belegt, übertreibe nichts darüber hinaus.

**Klartext:** Die offizielle MCP-Integration ist die Sparversion. Sie ist eine Fernbedienung mit Diagnose-Blick: Geräte schalten, Zustände und Logs lesen, Integrationen neu laden. Bauen oder reparieren kann Claude damit nichts. Keine Automation, kein Skript, kein Helfer, kein Dashboard, keine Datei, keine Add-on-Installation, kein HACS, und vor allem kein doppelter Boden. Der Vibecode Agent ist das Gegenteil: ein echter Admin-Zugang mit rund 100 Werkzeugen, der Konfiguration liest, schreibt, prüft und neu lädt und jede Änderung in einem eigenen Git-Verlauf sichert, mit Rollback auf jeden früheren Stand. Für „Licht an“ reicht die offizielle Integration. Für alles, wofür man Claude eigentlich an Home Assistant hängt, ist sie klar unterlegen.

| Fähigkeit | Offizielle Integration „Model Context Protocol“ | HA Vibecode Agent |
| --- | --- | --- |
| Geräte steuern | ja (Satz „Gerätesteuerung“ nur für freigegebene Entitäten; Satz „Home Assistant“ mit „Aktion ausführen“ für alles, nur Admin) | ja, jede Aktion (`ha_call_service`) |
| Zustände lesen | ja (freigegebene Entitäten, Templates) | ja, dazu kompakter Gesamtüberblick (`ha_get_snapshot`), gefilterte Listen |
| Verlauf | nur Statistiken (Mittel, Min, Max), keine einzelnen Zustandswechsel | Zustandsverlauf, Statistiken, Logbuch |
| Logs | ja (System-Log, auf HA OS auch Supervisor, Betriebssystem und Apps) | ja (Core-, Supervisor- und Host-Journal, Add-on-Logs) |
| Automationen und Skripte anlegen, ändern, löschen | nein (nur ausführen oder neu laden) | ja |
| Helfer anlegen | nein | ja |
| Dashboards und Themes | nein | ja (erzeugen, Vorschau, anwenden, löschen) |
| Dateien in `/config` lesen und schreiben | nein | ja, mit Pfadprüfung; `secrets.yaml` und Zugangsdaten standardmäßig gesperrt |
| Bereiche, Geräte, Entitäten umbenennen und zuordnen | nein (nur suchen) | ja |
| Add-ons installieren und konfigurieren | nein (starten oder stoppen höchstens über Aktionen) | ja, auch Repositories hinzufügen, starten, stoppen, aktualisieren |
| HACS | nein | ja (installieren, suchen, Integrationen installieren, aktualisieren, entfernen) |
| Blueprints importieren | nein | ja |
| Konfiguration prüfen | kein eigenes Werkzeug | ja (`ha_check_config`) |
| Sicherheitsnetz | keins | Git-Schattenrepository, Checkpoints, Diff, Rollback |
| Umfang | rund ein Dutzend Admin-Werkzeuge plus Assist-Gerätesteuerung | 101 Werkzeuge (Client 3.2.32) |

Ältere Home-Assistant-Versionen haben in der offiziellen Integration nur die Assist-Gerätesteuerung, dann ist der Abstand noch größer.

Fair bleiben: Die offizielle Integration funktioniert ohne Zusatz-Add-on mit Anmeldung direkt mit claude.ai. Für Sprachsteuerung über Assist darf sie bleiben. Für Claude ersetzt sie der Vibecode Agent.

## 0. Kurz prüfen

Der Nutzer liest ab, du brauchst dafür keine Werkzeuge:

| Was | Wo | Muss sein |
| --- | --- | --- |
| Installationsart, Architektur | Einstellungen > System > Reparaturen > ⋮ > Systeminformationen | **Home Assistant OS** (oder Supervised), Architektur **amd64** oder **aarch64**. Sonst abbrechen: Ohne Supervisor gibt es keine Add-ons, für andere Architekturen gibt es das Gateway nicht |
| Home Assistant Cloud | Einstellungen > Home Assistant Cloud | angemeldet, **Fernsteuerung** („Remote Control“) eingeschaltet |

Menünamen: Ab Home Assistant 2026.2 heißen Add-ons „Apps“ (Einstellungen > Apps). Ältere Versionen: Einstellungen > Add-ons > Add-on Store.

## 1. Sicherung

`https://my.home-assistant.io/redirect/backup/` > „Jetzt sichern“. Erst danach weiter.

## 2. HA Vibecode Agent installieren

1. `https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FCoolver%2Fhome-assistant-vibecode-agent` öffnen, „Hinzufügen“.
2. Im Store die Seite neu laden, **HA Vibecode Agent** öffnen, „Installieren“.
3. „Beim Start starten“ und „Watchdog“ einschalten, „Starten“. Konfiguration nicht ändern.
4. „Web-UI öffnen“: Dort steht der **Agent Key**. Kopieren und in den Passwortmanager.

## 3. MCP Gateway installieren (richtet den Webhook Proxy mit ein)

1. `https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Faxelcypher%2Fhassio-mcp-gateway` öffnen, „Hinzufügen“.
2. Store neu laden, **MCP Gateway** öffnen, „Installieren“ (lädt ein fertiges Image, etwa eine Minute). Home Assistant zeigt eine niedrigere Sicherheitsbewertung: Das Gateway braucht Zugriff auf die Add-on-Verwaltung, um den Webhook Proxy einzurichten. Das ist so gewollt.
3. Tab „Konfiguration“: **Agent Key** einfügen. Sonst nichts. Speichern.
4. Tab „Info“: „Beim Start starten“ und „Watchdog“ an, „Starten“.
5. Tab „Protokoll“: Es muss `HA Vibecode Agent reachable, Agent Key accepted` stehen. Danach richtet das Gateway den Webhook Proxy ein (Zeilen `Adding the repository …`, `Installing …`, `Starting the Webhook Proxy`), das dauert ein bis drei Minuten. Protokoll zwischendurch mit „Aktualisieren“ neu laden.
6. Es erscheint `Restart Home Assistant now …` (dazu eine Meldung unter Einstellungen > System > Reparaturen). Nur beim ersten Mal. **Den Nutzer fragen**, dann über die Reparaturmeldung oder Einstellungen > System > ⋮ > „Home Assistant neu starten“ neu starten.
7. Ein bis zwei Minuten nach dem Neustart steht im Protokoll des Gateways zwischen zwei Linien aus `=` die Zeile `Address for claude.ai …` und darunter `https://xxxxx.ui.nabu.casa/api/webhook/mcp_…`. Diese Adresse ist ein Admin-Zugang zu Home Assistant: sofort in den Passwortmanager, nie teilen. Ab hier `<WEBHOOK-URL>`. Weiter mit Schritt 5.

Abweichungen:

| Zeile im Gateway-Protokoll | Weiter |
| --- | --- |
| `Automatic Webhook Proxy setup did not work: …` | Schritt 4 (von Hand) |
| `The Webhook Proxy found no Nabu Casa address` | Fernsteuerung von Home Assistant Cloud einschalten (Schritt 0), dann Gateway neu starten |
| Fünf Minuten nach dem Neustart keine Adresse | Gateway einmal neu starten, es liest die Adresse erneut aus. Sonst steht sie im Protokoll von „Nabu Casa - Webhook Proxy for HA MCP“ in der Zeile `MCP Server URL (remote): …` |

## 4. Nur falls Schritt 3 scheitert: Webhook Proxy von Hand

1. `https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fhomeassistant-ai%2Fha-mcp` öffnen, „Hinzufügen“.
2. Store neu laden, **„Nabu Casa - Webhook Proxy for HA MCP“** installieren, falls das Gateway es nicht schon getan hat. Nicht die Variante „(Dev)“, nicht „Home Assistant MCP Server“ (ein zweiter Home-Assistant-Zugang neben dem Vibecode Agent würde Claude nur verwirren).
3. Tab „Konfiguration“: `mcp_server_url` = die Adresse `http://xxxxxxxx-mcp-gateway:3000/private_…`, die im Gateway-Protokoll zwischen zwei Strichlinien steht (ganz kopieren, geheim halten). `remote_url` leer lassen. Speichern.
4. „Starten“. Beim ersten Start meldet Home Assistant unter Einstellungen > System > Reparaturen, dass es neu starten muss. **Den Nutzer fragen**, dann über die Reparaturmeldung neu starten.
5. Nach dem Neustart im Protokoll des Webhook Proxys die Zeile `MCP Server URL (remote): https://xxxxx.ui.nabu.casa/api/webhook/mcp_…` suchen. Das ist `<WEBHOOK-URL>`, behandeln wie in Schritt 3.7.

## 5. claude.ai verbinden

1. claude.ai > Einstellungen > Connectors (je nach Konto „Anpassen“ bzw. „Plugins“) > „Add custom connector“.
2. Name `Zuhause`, URL `<WEBHOOK-URL>`, „Continue“. Die Anmelde-Einstellungen, die Claude erkennt, so lassen. „Add“, dann „Connect“, falls angezeigt.
3. Zeigt claude.ai kurz „Couldn't reach the MCP server“: nachsehen, ob der Connector trotzdem verbunden ist, das passiert beim ersten Handshake öfter.
4. Den alten Home-Assistant-Connector in claude.ai entfernen oder abschalten. Die Integration in Home Assistant darf für Assist bleiben.

Der Connector gilt auch in der Desktop- und der Handy-App von Claude. Claude Code: `claude mcp add --transport http zuhause <WEBHOOK-URL>`.

## 6. Optional: Anmeldung mit dem Home-Assistant-Konto anbieten

Nicht Standard, der Nutzer entscheidet. Biete es nach Schritt 5 einmal an, ebenso wenn er nach Sicherheit fragt oder die Adresse nach außen gelangt sein könnte. Sag es in etwa so: „Bisher schützt nur die geheime Adresse den Zugang. Wer sie kennt, hat Admin-Zugang zu deinem Home Assistant. Mit einer Zusatzanmeldung muss sich jede neue Verbindung außerdem mit deinem Home-Assistant-Konto anmelden. Die Funktion ist beim Webhook Proxy als Beta markiert und gegen claude.ai getestet. Soll ich sie einschalten?“ Sagt er nein, weiter mit Schritt 7.

**Einschalten** (machst du selbst, der Nutzer bestätigt nur):

1. Vorher sagen: Danach antwortet der Connector nicht mehr, bis der Nutzer ihn in claude.ai gelöscht und neu angelegt und sich einmal mit seinem Home-Assistant-Konto angemeldet hat. Erst nach seinem Ja weiter.
2. `homeassistant_ha_get_addon_options`, Slug `81f33d0f_ha_mcp_webhook_proxy` (sonst den Slug von „Nabu Casa - Webhook Proxy for HA MCP“ aus `homeassistant_ha_list_installed_addons`). `enable_oauth: true` und `oauth_mode: "ha_auth"` ergänzen und mit `homeassistant_ha_set_addon_options` die **vollständigen** Optionen schreiben (`mcp_server_url` muss drinbleiben).
3. `homeassistant_ha_restart_addon` mit demselben Slug. Home Assistant selbst nicht neu starten. Ein Fehler bei diesem Aufruf ist möglich, der Neustart läuft trotzdem.
4. Der Nutzer löscht in claude.ai den Connector `Zuhause` und legt ihn neu an wie in Schritt 5 (claude.ai merkt sich die Anmeldeart je Connector). Erkannte Einstellungen lassen („Sign in now“ bzw. „when needed“, „Use Claude's published identity“), OAuth-Felder leer; verlangt claude.ai ein Client Secret, geht jeder Wert. „Connect“ öffnet die Anmeldung von Home Assistant: mit einem Admin-Konto anmelden, zustimmen.
5. Neuer Chat: Die Werkzeuge `homeassistant_…` sind wieder da.

Ohne Connector (z. B. weil er gerade nicht verbunden ist) klickt der Nutzer Schritt 2 und 3 selbst: Webhook Proxy > Konfiguration > unten „nicht genutzte optionale Konfigurationsoptionen anzeigen“, `enable_oauth` an, `oauth_mode` auf `ha_auth`, speichern, Add-on neu starten.

**Zugang entziehen**, z. B. für ein verlorenes Handy: Home Assistant > Profil > Sicherheit > das Aktualisierungs-Token des Connectors löschen.

**Abschalten oder klappt nicht:** Der Nutzer stellt in der Konfiguration des Webhook Proxys `enable_oauth` aus und speichert. Dann **Home Assistant** neu starten (nach Rückfrage; laut Doku des Proxys reicht beim Abschalten ein Add-on-Neustart nicht). Danach den Connector löschen und neu anlegen.

## 7. Obsidian anhängen

Der MCP-Server für Obsidian läuft schon. Du hängst ihn nur ans Gateway, damit alles über einen Connector geht. Das machst du selbst über die Werkzeuge des Gateways, der Nutzer bestätigt nur den Neustart.

1. `homeassistant_ha_list_installed_addons`: Das Add-on suchen, das den MCP-Server für Obsidian bzw. die CouchDB stellt (Name enthält meist „MCP“, „Obsidian“ oder „LiveSync“). Nicht gemeint sind die CouchDB selbst, „MCP Gateway“, der Webhook Proxy und der Vibecode Agent. Ist es nicht eindeutig, den Nutzer fragen. Läuft der Server nicht als Add-on, nimmst du die Adresse, die der Nutzer bisher in claude.ai für Obsidian eingetragen hat.
2. `homeassistant_ha_addon_info` mit dessen Slug: `hostname` ablesen, dazu den Port im Container (linke Seite unter `network`, z. B. `8787/tcp`). Die Adresse lautet `http://<hostname>:<Port>/mcp`. Steht in der Info oder im bisherigen Connector ein anderer Pfad als `/mcp`, diesen nehmen.
3. Token: `homeassistant_ha_get_addon_options` des MCP-Add-ons; meist eine Option wie `MCP_AUTH_TOKEN`, `auth_token` oder ein Passwort. Ohne Treffer den Nutzer fragen. Den Token nie im Chat wiederholen.
4. Gateway-Optionen lesen: `homeassistant_ha_get_addon_options`, Slug `69f80de3_mcp_gateway` (sonst Slug von „MCP Gateway“ aus Schritt 7.1). An `servers` anhängen: `{"name": "obsidian", "url": "http://<hostname>:<Port>/mcp", "token": "<Token>"}` (`token` weglassen, wenn der Server keinen verlangt). Mit `homeassistant_ha_set_addon_options` die **vollständigen** Optionen schreiben, `ha_agent_key` muss drinbleiben.
5. Dem Nutzer sagen, dass der Neustart diese Verbindung trennt und er danach einen neuen Chat beginnt. Nach seinem Ja `homeassistant_ha_restart_addon` mit dem Gateway-Slug; ein Fehler oder Timeout dabei ist normal.
6. Im neuen Chat gibt es Werkzeuge `obsidian_…`, im Gateway-Protokoll steht `Targets: homeassistant, obsidian`. Dann den bisherigen Obsidian-Connector in claude.ai abschalten, sonst sind die Werkzeuge doppelt da.

Obsidian läuft so über die CouchDB in Home Assistant und braucht keinen eingeschalteten PC. Weitere MCP-Server (jeder HTTP-MCP-Server, npm-Server per `npx`) bindest du später genauso an; der Nutzer gibt dir dafür den Link `https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md`.

## Prüfen

1. In Claude erscheinen Werkzeuge `homeassistant_…` und, falls angebunden, `obsidian_…` und die der weiteren Server.
2. Lesen: `homeassistant_ha_list_automations` mit `ids_only=true`.
3. Schreiben mit Sicherheitsnetz: `homeassistant_ha_create_checkpoint`, Helfer `input_boolean` „MCP-Test“ anlegen, wieder löschen, `homeassistant_ha_end_checkpoint`.
4. Von unterwegs: in der Claude-Handy-App mit WLAN aus eine Frage zu Home Assistant stellen.

## Arbeitsweise danach

- Zu Beginn jeder Änderung `ha_create_checkpoint`, am Ende `ha_end_checkpoint`; vor Neuladen oder Neustart `ha_check_config`.
- Neustart, Löschen, Rollback, Deinstallieren, HACS-Gesamtupdate: vorher den Nutzer fragen.
- Kontingent: Den Connector nur in Chats einschalten, in denen er gebraucht wird. Werkzeuge mit kleinen Antworten nutzen (`ids_only`, `summary_only`, kleines `page_size`, `ha_get_snapshot` mit kleinem `include`).
- Updates aller drei Add-ons kommen über Home Assistant wie bei jedem Add-on.
- Weitere MCP-Server: Der Nutzer gibt dir den Link zu `CLAUDE-ADD-SERVER.md` (siehe Schritt 7).

## Fehlerbilder

| Symptom | Abhilfe |
| --- | --- |
| MCP Gateway erscheint nicht im Store | Store > ⋮ > „Nach Updates suchen“; Architektur prüfen (nur amd64, aarch64) |
| Installation des Gateways scheitert beim Herunterladen | später erneut versuchen; bleibt es, ist das Image nicht öffentlich: dem Herausgeber des Repositorys melden |
| Gateway-Protokoll: `Agent Key is missing` | Schritt 3.3, speichern, starten |
| `Automatic Webhook Proxy setup did not work` | Schritt 4 |
| `rejects the Agent Key` | Key erneut aus der Web-UI des Vibecode Agents kopieren |
| `HA Vibecode Agent not reachable` | Vibecode Agent starten. Läuft er: auf seiner Info-Seite den Hostnamen ablesen und im Gateway (optionale Optionen) `ha_agent_url` = `http://<Hostname>:8099` setzen |
| Webhook Proxy startet nicht, „No running MCP addon found“ | `mcp_server_url` fehlt: Gateway neu starten (setzt sie selbst) oder Schritt 4.3 |
| Meldung „Invalid target_url“ | Adresse aus dem Gateway-Protokoll erneut ganz kopieren |
| Keine Adresse mit `ui.nabu.casa` | Fernsteuerung von Home Assistant Cloud einschalten, Gateway neu starten |
| claude.ai erreicht nichts | Reparaturen prüfen (Neustart aus Schritt 3.6 erledigt?); Webhook Proxy einmal neu starten; Adresse im Protokoll mit der im Connector vergleichen, Connector neu anlegen |
| claude.ai meldet Fehler, unter Einstellungen > System > Protokolle meldet `mcp_proxy` einen Verbindungsfehler | Gateway > Tab „Netzwerk“: Port 3000 eintragen, speichern, neu starten; `mcp_server_url` = `http://<IP von Home Assistant>:3000/private_…` (gleicher Pfad), Webhook Proxy neu starten |
| Anmeldung (Schritt 6) scheitert | Konto ohne „Kann sich nur aus dem lokalen Netzwerk anmelden“ nehmen; Connector neu anlegen; sonst Schritt 6 „Abschalten“ |
| Keine `obsidian_…`-Werkzeuge | MCP-Add-on läuft nicht; Hostname, Port oder Pfad falsch (Schritt 7.2); Token falsch. Gateway-Protokoll: `Skipped server …` nennt Fehler im Eintrag, Warnungen mit `upstream 'obsidian'` den Verbindungsfehler |
| Protokoll des MCP-Add-ons: `Forbidden: Host not allowed` | Der Server läuft ohne Token und nimmt nur lokale Aufrufe an: im MCP-Add-on einen Token setzen und in den Gateway-Eintrag übernehmen |
| Webhook-Adresse ist nach außen gelangt | Webhook Proxy deinstallieren, Gateway neu starten (installiert ihn neu, neue Adresse), Home Assistant neu starten, Connector mit der neuen Adresse neu anlegen; Schritt 6 anbieten |

## Rückweg

Jeweils nach Ja des Nutzers:

- **Einzelne Änderung falsch:** `ha_git_history`, dann `ha_git_rollback` auf den Stand davor, danach `ha_check_config`.
- **Home Assistant startet nicht sauber:** Sicherung aus Schritt 1 zurückspielen.
- **Zugang von außen weg:** Connector löschen. Im Gateway unter Konfiguration > „nicht genutzte optionale Konfigurationsoptionen anzeigen“ `setup_webhook_proxy` ausschalten, speichern (sonst installiert es den Proxy beim nächsten Start wieder). Mit dem Vibecode Agent (`ha_delete_file`, vorher Checkpoint) in `/config` den Ordner `custom_components/mcp_proxy/` und die Datei `.mcp_proxy_config.json` löschen (geht das nicht: Add-on „File editor“), Webhook Proxy deinstallieren, sein Repository im Store entfernen, Home Assistant neu starten.
- **Gateway oder Vibecode Agent weg:** Add-on deinstallieren, Repository im Store entfernen. Ohne Vibecode Agent den alten Home-Assistant-Connector wieder einschalten.
- **Obsidian:** Eintrag aus `servers` entfernen (wie Schritt 7.4 und 7.5), den bisherigen Obsidian-Connector in claude.ai wieder einschalten.

## Kosten

- Nichts Neues. Der Weg nutzt das vorhandene Home-Assistant-Cloud-Abo. Keine Domain, kein Tunnel-Abo, keine kostenpflichtige API. Alle drei Add-ons sind Open Source und kostenlos.
- Kündigt der Nutzer Home Assistant Cloud, fällt der Zugang für claude.ai weg. Kostenloser Ersatz wäre das Tailscale-Add-on mit Funnel (Port 443) und `remote_url` im Webhook Proxy; nur auf Wunsch.
- Kontingent: Rund 100 Home-Assistant-Werkzeuge plus die weiteren Server belegen in jedem Chat mit eingeschaltetem Connector Platz. Darum den Connector nur bei Bedarf einschalten.

## Quellen (nur bei Fehlern öffnen)

- MCP Gateway, Doku: https://github.com/axelcypher/hassio-mcp-gateway/blob/main/mcp_gateway/DOCS.md · weitere Server: https://raw.githubusercontent.com/axelcypher/hassio-mcp-gateway/main/CLAUDE-ADD-SERVER.md
- HA Vibecode Agent: https://github.com/Coolver/home-assistant-vibecode-agent
- Webhook Proxy, Doku: https://github.com/homeassistant-ai/ha-mcp/blob/master/homeassistant-addon-webhook-proxy/DOCS.md
- Offizielle Integration: https://www.home-assistant.io/integrations/mcp_server/ · KI-Werkzeuge: https://www.home-assistant.io/integrations/llm/#list-of-home-assistant-ai-tools
- Claude Custom Connectors: https://claude.com/docs/connectors/custom
