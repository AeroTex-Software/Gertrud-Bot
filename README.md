# Aerotex Bot

Discord-Bot fuer den Aerotex-Server. JavaScript, discord.js. Icons sind als `[icon: xyz]` hinterlegt und koennen spaeter durch Discord-Emojis ersetzt werden.

## Funktionen

- Willkommensnachricht in `1541100920702767164`, mit erzeugtem Bild: Name mittig, Profilbild im Kreis
- Regeln aus `messages/Regeln.md` im Kanal `1541100982291800075`, automatisch aktuell
- Gemeindeamt in `1541101902085755010`: Rollen geben und nehmen, Tickets
- Automod: Schimpfwortfilter, Nachricht loeschen, private Verwahrung, Auszeiten bei schweren Woertern
- Mod-Log in `1565789723698536580`
- Invite-Tracking in `1571908676812280019`: persönliche Einladungslinks, Beitritts-/Austritts-Zählung und Statistik
- Status wechselt alle 10 Minuten zwischen Aktivitaeten wie Tee kochen, Stricken oder Kuchen essen

## Einrichtung

1. Node 20 oder neuer installieren.
2. `.env.example` nach `.env` kopieren und ausfuellen:

```
DISCORD_TOKEN=...
GUILD_ID=...
```

3. Im Discord Developer Portal beim Bot aktivieren:
   - `SERVER MEMBERS INTENT`
   - `MESSAGE CONTENT INTENT`
4. Bot einladen mit den Berechtigungen:
   - Nachrichten verwalten
   - Mitglieder moderieren
   - Rollen verwalten
   - Private Threads erstellen
   - Threads verwalten
   - Nachrichten senden
   - Nachrichten in Threads senden
   - Links einbetten
   - Nachrichtenverlauf lesen
   - Dateien anhaengen
5. Starten:

```
npm install
npm start
```

`data/profanity-de.txt` und `data/profanity-en.txt` sind bereits enthalten. Mit `npm run update-words` lassen sie sich aus den öffentlichen Listen von LDNOOBW aktualisieren.

## Konfiguration

`config.json`:

- `guildId`: Server-ID, alternativ `GUILD_ID` in `.env`
- `channels`: Kanaele fuer Willkommen, Regeln, Gemeindeamt und Mod-Log sowie `ticketCategory` (Kategorie, in der Tickets als eigene Kanaele entstehen)
- `roles.staffNames` / `roles.staffIds`: Team-Rollen. Diese Rollen sind vom Automod ausgenommen.
- `roles.selfAssignable`: Rollen fuer das Gemeindeamt. Entweder `roleId` setzen oder `roleName` exakt wie die Rolle benennen. Nicht gefundene Rollen werden ausgeblendet.
- `welcome.title`, `welcome.text`: Titel und Text der Willkommensnachricht. Platzhalter: `{mention}`, `{count}`, `{server}`, `{rules}`
- `welcome.banner`: Vorlage, Schrift und Positionen fuer Name und Profilbild
- `rules.banner.file`: Banner der Regel-Nachricht
- `automod.whitelist`: harmlose Woerter, die nicht gefiltert werden
- `automod.extraWords`: eigene Woerter fuer den normalen Filter
- `automod.severe.extraWords`: eigene Woerter fuer schwere Verstoesse
- `automod.severe.ladder`: Auszeit-Stufen. Standard: 1. Verstoss 30 Minuten, 2. 2 Stunden, 3. 1 Tag, 4. 7 Tage.
- `automod.severe.resetAfterDays`: Zeitraum, nach dem Verwahrungen verfallen
- `tickets.transcriptLimit`: Anzahl Nachrichten im Protokoll
- `inviteRewards`: optionale Belohnungen. Einträge wie `{ "invites": 5, "roleId": "...", "label": "5 Einladungen" }` vergeben die Rolle automatisch ab der angegebenen Anzahl **aktiver** Einladungen.
- `commands.clear.roleIds`: Rollen, die `/clear` ausfuehren duerfen (Standard: Team-Rolle)
- `presence.intervalMinutes`: Wechsel des Status (Standard: 10)
- `presence.type`: Anzeigetyp, `watching`, `playing`, `listening` oder `competing`
- `presence.activities`: Liste der Status-Texte. Jede Runde wird gemischt, keine direkte Wiederholung.

## Willkommen

Beim Beitritt erzeugt der Bot ein Bild aus `assets/welcome-banner.png`. Der Anzeigename wird mittig gesetzt, das Profilbild in den Kreis rechts. Beides wird bei jedem Beitritt neu gezeichnet.

- `welcome.banner.file`: Vorlage, Standard 1024x202
- `welcome.banner.avatar`: `x`, `y` und `radius` des Kreisbereichs
- `welcome.banner.name`: `x`, `y`, `maxWidth`, `maxSize`, `minSize`
- `welcome.banner.font`: Schriftdatei, Standard `assets/fonts/BebasNeue-Regular.ttf` (OFL)
- `welcome.banner.ringColor` / `welcome.banner.ringWidth`: optionaler Rand um das Profilbild

Der Text der Nachricht kommt aus `welcome.text`. Schlaegt das Bild fehl, wird die Nachricht ohne Bild gesendet.

## Status

Der Bot zeigt alle 10 Minuten eine andere Aktivitaet aus `presence.activities`. Die Reihenfolge wird gemischt, damit nicht zweimal hintereinander derselbe Text erscheint. Nach Aenderungen an der Liste den Bot neu starten.

## Regeln

`messages/Regeln.md` bearbeiten. Der Bot erkennt Aenderungen automatisch und aktualisiert den Regel-Kanal. Zusaetzlich wird alle 15 Minuten abgeglichen und geloeschte Beitraege werden neu erstellt.

Der Regel-Kanal muss ein normaler Textkanal sein, kein nativer Discord-Regelkanal.

Manuell: `/regeln`

Aufbau der Datei:

```
# Titel
> Einleitung

## Emoji Abschnitt
Text
```

Jede `##`-Zeile wird eine Regel mit eigener Ueberschrift. Die Einleitung direkt unter dem Titel erscheint als Zitat. `###`-Zeilen werden innerhalb einer Regel fett dargestellt. Server-Emojis koennen als `:Emoji_Name:` geschrieben werden und werden automatisch ersetzt.

Die Regeln erscheinen als ein Beitrag mit Banner (`Media/regeln-banner.png`), Titel, Einleitung und den Regelabschnitten. Der Bannerpfad kommt aus `rules.banner.file`. Bei sehr viel Text wird automatisch auf mehrere Nachrichten verteilt.

Aendert sich `messages/Regeln.md` oder das Banner, aktualisiert der Bot den Beitrag. Ist alles unveraendert, passiert nichts. Alte Regel-Beitraege mit Embeds werden dabei durch die neue Darstellung ersetzt.

## Gemeindeamt

Der Beitrag wird aus `messages/Gemeindeamt.md` gelesen. Der Bot legt ihn beim Start an oder aktualisiert ihn automatisch. Aenderungen an der Datei werden sofort uebernommen. `/gemeindeamt` erzwingt ein Update.

Vor jedem Update loescht der Bot alle eigenen alten Nachrichten im Gemeindeamt-Kanal und stellt den Beitrag danach neu ein. Nachrichten anderer Mitglieder bleiben unberuehrt.

- `Rollen`: Menue mit den konfigurierten Rollen. Erneutes Auswaehlen entzieht die Rolle.
- `Ticket`: Formular mit Anliegen. Es entsteht ein eigener privater Kanal unter `channels.ticketCategory`. Das Team wird benachrichtigt.
- `Schliessen` im Ticket: Das Protokoll geht ins Mod-Log, danach wird der Ticket-Kanal geloescht. Klappt das Loeschen nicht, wird der Kanal in `closed-...` umbenannt und der Nutzer ausgeschlossen.

Der Nutzer sieht nur sein eigenes Ticket. Mitglieder der Rollen aus `roles.staffIds` / `roles.staffNames` sehen alle Tickets ueber Rollen-Berechtigungen.

Fuer Tickets braucht der Bot `Kanaele verwalten` und `Rollen verwalten` (oder Administrator).

## Einladungen

Im Kanal `channels.invite` (`1571908676812280019`) steht dauerhaft eine Standardnachricht mit zwei Buttons. Der Bot legt sie beim Start an, repariert sie bei Änderungen an `messages/Invites.md` und stellt sie alle 10 Minuten wieder her, falls sie gelöscht wurde.

- `Link erstellen`: erzeugt einen persönlichen, unbegrenzt gültigen Invite-Link. Jedes Mitglied darf genau einen Link besitzen. Der Link wird in Supabase gespeichert.
- Erneutes Drücken bei bestehendem Link: zeigt den vorhandenen Link und bietet an, ihn zu ersetzen. Beim Ersetzen wird der alte Discord-Invite gelöscht und der Datenbankeintrag überschrieben.
- `Statistik anzeigen`: zeigt alle Mitglieder, die über den eigenen Link beigetreten sind, mit Beitrittsdatum, Status (aktiv/verlassen) sowie Gesamt-, Aktiv- und Verlassen-Zähler.

Beim Beitritt vergleicht der Bot die Nutzungszahlen der Server-Invites mit dem Stand beim Start und ordnet den verwendeten Code über die Datenbank dem Ersteller zu. Verlässt ein Mitglied den Server, wird der Beitritt als `left` markiert und zählt nicht mehr als aktiv. Dadurch funktioniert das Tracking auch, wenn der Bot den Link selbst erzeugt hat.

Voraussetzungen:

- Bot-Intent `Guild Invites` im Discord Developer Portal aktivieren.
- Bot-Recht `Server verwalten` (oder Administrator), damit Invites gelesen und erstellt werden können.
- Supabase konfigurieren: `supabase-config.json` mit `{ "url": "...", "anonKey": "..." }` anlegen oder `SUPABASE_URL` / `SUPABASE_ANON_KEY` setzen. Mit `serviceRoleKey` (bzw. `SUPABASE_SERVICE_ROLE_KEY`) wird der Service-Role-Key bevorzugt; dieser umgeht RLS und braucht keine Policies.
- `supabase-setup.sql` einmal im Supabase-SQL-Editor ausführen (enthält Mitglieder- und Invite-Tabellen, Rechte und RLS-Policies). Die Datei ist mehrfach ausführbar. Die Einzeldateien `supabase-members.sql` und `supabase-invites.sql` enthalten denselben Inhalt getrennt.
- Prüfen mit `npm run db:check`: testet Schreibzugriff auf `users`, `user_invites` und `invite_joins` und nennt die fehlende Maßnahme.

Kann Supabase nicht schreiben (z. B. fehlende RLS-Policy), speichert der Bot Invites und Beitritte automatisch lokal in `data/store.json`, damit Links und Statistik trotzdem funktionieren. Sobald `supabase-setup.sql` ausgeführt wurde, nutzt der Bot wieder Supabase als primäre Quelle.

## Kanal leeren

`/clear` loescht alle Nachrichten im aktuellen Kanal, nach einer Bestaetigung. Zugelassen sind nur Mitglieder mit einer Rolle aus `commands.clear.roleIds` sowie der Serverinhaber.

Der Befehl entfernt auch angepinnte Nachrichten und Nachrichten, die aelter als 14 Tage sind. Das Ergebnis wird im Mod-Log protokolliert. Die Antwort auf den Befehl ist nur fuer den Ausfuehrenden sichtbar.

## Automod

Der Filter nutzt die öffentlichen Listen von LDNOOBW sowie `data/severe.txt` fuer schwere Woerter. Er erkennt auch einfache Schreibweisen mit Zahlen statt Buchstaben.

Ablauf:

1. Nachricht wird geloescht.
2. Der Nutzer bekommt eine Verwahrung per DM. Ist die DM geschlossen, kann sie nicht zugestellt werden.
3. Bei schweren Woertern wird zusaetzlich eine Auszeit nach Stufen gesetzt.
4. Alles wird im Mod-Log protokolliert, inklusive Treffer und Nachricht hinter Spoiler.

Team-Rollen, Team-Rechte und der Mod-Log-Kanal sind ausgenommen. Weitere Ausnahmen: `automod.exemptChannelIds`, `automod.exemptRoleIds`, `automod.exemptRoleNames`.

## Befehle

- `/regeln`: Regeln neu einlesen
- `/gemeindeamt`: Beitrag sofort aktualisieren
- `/verwarnung`: Mitglied verwarnen
- `/auszeit`: Auszeit setzen
- `/akte`: Verwahrungen und Verwarnungen anzeigen
- `/invite`: persönlichen Einladungslink erstellen oder vorhandenen anzeigen
- `/clear`: alle Nachrichten im aktuellen Kanal loeschen, nur Team-Rollen aus `commands.clear.roleIds`

## Verwaltung (WebUI)

Die Verwaltungsoberfläche startet mit dem Bot und läuft intern auf Port `3030`. Öffentlich erreichbar ist sie über den Reverse Proxy unter `https://management.aerotex.maximilian-grimm.de`.

Konfiguration in `admin-config.json` (wird nicht ins Repository hochgeladen):

```json
{
  "admin": {
    "port": 3030,
    "publicUrl": "https://management.aerotex.maximilian-grimm.de",
    "secureCookies": true,
    "discord": {
      "clientId": "",
      "clientSecret": "OAuth2-Client-Secret der Bot-Application",
      "allowedUserIds": ["1414700262941130927"]
    }
  }
}
```

- Die Anmeldung läuft ausschließlich über Discord (`/login` → „Via Discord fortfahren“).
- `clientId` kann leer bleiben; dann wird die ID der Bot-Application verwendet.
- `clientSecret` stammt aus dem Discord Developer Portal → *Applications → (Bot-App) → OAuth2 → Client Secret*. Alternativ per Umgebungsvariable `DISCORD_CLIENT_SECRET` (bzw. `DISCORD_CLIENT_ID`).
- `allowedUserIds` sind die einzigen Discord-Konten mit Zugriff. Überschreibbar per `ADMIN_DISCORD_IDS` (kommagetrennt). Standard ist `1414700262941130927`.
- Im Developer Portal muss `https://management.aerotex.maximilian-grimm.de/auth/discord/callback` als Redirect-URI eingetragen sein.
- `publicUrl` bestimmt die Log-Ausgabe und sichere Cookies. Alternativ per Umgebungsvariable `ADMIN_PUBLIC_URL`.
- `secureCookies` ist bei einer `https://`-Adresse automatisch aktiv und kann bei lokalem Testen über HTTP auf `false` gesetzt werden.
- `SESSION_SECRET` in `.env` oder `admin.sessionSecret` in `admin-config.json` setzen; sonst wird ein unsicherer Standardwert verwendet.
- Der Reverse Proxy muss **alle** Pfade an `http://127.0.0.1:3030` weiterreichen (kein SSO/Forward-Auth davor) und `X-Forwarded-Proto`/`X-Forwarded-Host` setzen.

### GitHub-Release-Ankündigungen

Unter *GitHub* im Control Center lassen sich Repositories verknüpfen; veröffentlichte Releases werden dann in den gewählten Discord-Kanal gepostet.

- **Automatisch (empfohlen):** `GITHUB_TOKEN` in der `.env` setzen (klassischer Token mit `repo`- bzw. `admin:repo_hook`-Recht oder Fine-grained Token mit *Repository → Administration: Read and write*). Der Bot legt den Webhook dann selbst an bzw. aktualisiert ihn – auch beim Start – und hält das Secret synchron.
- **Manuell:** In GitHub *Settings → Webhooks → Add webhook* die im Control Center angezeigte Payload-URL eintragen, Content-Type `application/json`, Event nur *Releases*. Das im Control Center angezeigte Secret als „Secret“ hinterlegen. Weicht es ab, lehnt der Bot Zustellungen mit „Signatur ungültig“ ab.
- Über `GITHUB_WEBHOOK_SECRET` lässt sich ein globales Secret erzwingen (statt der pro Repository erzeugten Secrets).

## Deployment

Der Workflow `.github/workflows/deploy.yml` lädt bei jedem Push auf `main` den Stand als ZIP auf den Pelican-Panel-Server (Pterodactyl-kompatible Client-API), entpackt ihn und startet den Server neu. Fehlen die Secrets, wird der Deploy übersprungen.

Repository: <https://github.com/AeroTex-Software/Gertrud-Bot>

Secrets im Repository (`Settings → Secrets and variables → Actions`):

- `PTERO_PANEL_URL`: Panel-URL ohne `/api/client`, zum Beispiel `https://panel.example.com`
- `PTERO_SERVER_ID`: Server-Identifier aus der Panel-URL
- `PTERO_API_KEY`: Client-API-Key mit Datei- und Power-Rechten
  - Pelican: **Profil → API Keys → Create API Key** (Beginnt mit `pacc_`). Kein Application-API-Key (`papp_`) aus dem Admin-Bereich verwenden – der wird von `/api/client` mit HTTP 403 abgelehnt.
  - Pterodactyl: **Account → API Credentials** (Beginnt mit `ptlc_`, nicht `ptla_`).
  - „Allowed IPs“ beim Erstellen leer lassen, sonst blockiert der Key die wechselnden GitHub-Actions-IPs.

Der Server braucht Node.js 18.17 oder neuer (laeuft auch auf Node.js 19). Als Startbefehl `sh start.sh` verwenden; das Skript installiert die Abhaengigkeiten und startet `src/index.js`.

`data/store.json`, `.env` und `node_modules` werden nicht mit hochgeladen und bleiben erhalten. Aendern sich Abhaengigkeiten in `package.json`, einmal `npm install` im Panel-Terminal ausfuehren.

Vor dem Deploy prueft der Workflow das Docker-Image (Node.js 20+) und die `package.json` auf dem Server. Laeuft dort ein anderes Projekt, bricht er ab. Mit der Repository-Variable `PTERO_ALLOW_REPLACE=true` laesst sich das bewusst ueberschreiben.

## Icons

Alle sichtbaren Platzhalter haben die Form `[icon: xyz]`. Nach dem Hochladen eigener Emojis den Platzhalter durch `<:name:id>` ersetzen. Dateien mit `check:allow-emoji` duerfen voruebergehend Unicode-Emojis enthalten.

## Pruefen

```
npm run check
```

Prueft Syntax, Filtertests und dass keine Emojis in den Dateien stehen.
