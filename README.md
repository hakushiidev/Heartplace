# Heartplace

Beziehungs-Web-App für Paare.

**Funktionen**

- **Start (Dashboard):** Zusammen-seit-Zähler, Countdown zu Jahrestag und
  Geburtstagen, Paarfoto, Frage des Tages, Stimmung, nächstes Date, letzte
  Erinnerungen, Liebesnachrichten, Bucket-List-Fortschritt, Statistik,
  Kalendervorschau, Gedanke des Tages. Jede Person ordnet ihre Widgets selbst
  an (verschieben, Größe, ausblenden, entfernen, hinzufügen, einstellen).
- **Erinnerungen:** Fotogalerie mit Alben, Kommentaren, Favoriten, Lightbox und
  Slideshow · Momente · Timeline · An diesem Tag · Zeitkapseln
- **Planer:** Kalender (Monat/Woche/Tag, Wiederholungen, Erinnerungen) · Dates
  · Bucket List · Wunschliste · Einkaufsliste (live) · Aufgaben · Reisen mit
  Reiseplan und Packliste · Geschenke · Notizen · Rezepte
- **Aktivitäten:** Tagesfrage (verborgen, gemeinsam aufdecken, Verlauf,
  eigene Fragen) · Paar-Quiz · Stimmung · Love Notes (Bild, Sticker, Farben,
  geplanter Versand, privat, Pinboard) · Nachrichtenglas · Date-Generator ·
  Würdest du lieber · This or That · Paar-Bingo · Entscheidungsrad ·
  Haustier · Puzzle · Musik-Wunschliste
- **Unsere Welt:** Karte mit selbst eingetragenen Orten (OpenStreetMap, kein
  Standort-Tracking) · Orte · Meilensteine · Statistik
- **Steckbrief:** Pronomen, Geschlecht, Sexualität, Geburtstag mit Sternzeichen,
  Hobbys, Liebessprachen, Lieblingsdinge und kleine Entweder-oder-Fragen. Neue
  Konten füllen ihn nach der Registrierung aus, bevor sie sich verbinden können.
  Heikle Angaben lassen sich vor dem Partner verbergen.
- **Zyklus (privat):** Periodenplaner nur für das eigene Konto – Beginn/Ende
  eintragen (auch nachträglich), freiwillige Tagesangaben (Stärke, Stimmung,
  Beschwerden, Notiz), Kalender mit eingetragenen und geschätzten Tagen,
  vorsichtige Schätzung als Zeitraum (erst ab zwei Zyklen), Statistik, Export
  (CSV/JSON), alles löschen. Erinnerungen und Freigabe für den Partner sind
  standardmäßig aus. Keine medizinischen Aussagen, keine fruchtbaren Tage.
- **Intim (privat):** Tagebuch nur für das eigene Konto – Selbstbefriedigung und
  Sex mit einem Tippen oder mit Uhrzeit/Bewertung/Notiz, Lust pro Tag (1–5),
  Kalender, Verlauf (30/90 Tage, 12 Monate, 12-Wochen-Grafik), CSV-Export,
  alles löschen. Keine Freigabe an den Partner. Dazu ein Libido-Selbsttest
  (15 Fragen, Gesamtwert, vier Teilbereiche, spontan vs. responsiv), der nur im
  Browser rechnet und nichts speichert (`public/libido/`).
- **Öffentliches Profil:** eigene Seite unter `/u/<link>`, standardmäßig aus.
  Man wählt selbst, was zu sehen ist; Persönliches (Wohnort, Geschlecht,
  Sexualität, Alter) ist erst nach Anhaken sichtbar. Ohne Konto aufrufbar,
  `noindex`, Link jederzeit neu erzeugbar. Gespeichert in `users.settings`,
  dafür ist kein neues SQL nötig.
- **Profile:** eigenes Profil, Paarprofil (Name, Bild, Banner, Song, Spitznamen),
  sechs Themes (Strawberry Milk, Dreamy Lavender, Matcha Garden, Cloud Nine,
  Peach Blossom, Midnight Love), Akzentfarbe, Schrift, Hintergrund, Deko,
  Symbole und Widget-Stil – alles pro Person
- **Mitteilungen:** Zentrale mit gelesen/ungelesen, Einstellungen je Art,
  Ruhezeiten, Live-Benachrichtigung
- **Überall:** Suche, Tags, Favoriten, Archiv mit Wiederherstellen, Sortierung,
  Schnell-Erstellen-Menü, Live-Abgleich zwischen euch beiden
- **Sichtbarkeit** pro Eintrag: *Gemeinsam*, *Privat* (nur du) oder
  *Überraschung* (nur du, bis du es freigibst)
- Bewusst **ohne** Punkte, Level, Streaks, Ranglisten oder Abzeichen

**Stack:** Node.js 22 (Express 5, EJS), PostgreSQL, Docker.

## Architektur

```
Browser ──HTTPS──▶ VPS (Reverse-Proxy, TLS) ──WireGuard──▶ NAS: heartplace :8098 ──▶ PostgreSQL (NAS)
```

## 1. Datenbank vorbereiten (als Admin)

Die App legt **keine** Tabellen an. Das Schema liegt in `db/` und wird vom
Datenbank-Admin ausgeführt. Die Dateien findest du im Repo unter `db/`
(oder direkt: `https://raw.githubusercontent.com/hakushiidev/Heartplace/HEAD/db/001_init.sql`). `webuser` bekommt dabei nur Lese- und Schreibrechte
(`SELECT`, `INSERT`, `UPDATE`, bei Sitzungen auch `DELETE`), aber kein `CREATE`.

```sql
-- einmalig, als Admin
CREATE ROLE webuser LOGIN PASSWORD 'dein-db-passwort';   -- falls noch nicht vorhanden
CREATE DATABASE heartplace_db;                         -- falls noch nicht vorhanden
GRANT CONNECT ON DATABASE heartplace_db TO webuser;
```

```bash
psql -h <nas-ip> -U <admin> -d heartplace_db -f db/001_init.sql
```

Alle Dateien in `db/` der Reihe nach ausführen:

| Datei | Inhalt |
|---|---|
| `001_init.sql` | Benutzer und Sitzungen |
| `002_partner.sql` | Partner-Verbindung (Paare, Einladungscodes) |
| `003_profile_media.sql` | Profil (Bio, Profilbild), Einstellungen, Bilder, Sichtbarkeit |
| `004_shared.sql` | Paare bleiben beim Trennen erhalten, Jahrestag, Bildanhänge, Kommentare |
| `005_photos.sql` | Fotogalerie und Alben |
| `006_memories.sql` | Momente und Zeitkapseln |
| `007_planner.sql` | Kalender, Dates, Bucket List, Wunschliste, Einkauf, Aufgaben, Geschenke |
| `008_trips_notes_recipes.sql` | Reisen, Notizen, Rezepte |
| `009_dashboard.sql` | Dashboard-Anordnung, Stimmung, Liebesnachrichten, Tagesfrage |
| `010_account_delete.sql` | Erlaubt das Löschen des eigenen Kontos |
| `011_activities_world.sql` | Aktivitäten, Unsere Welt, Mitteilungen, Tags, Archiv, Paarprofil |
| `012_profile_details.sql` | Steckbrief im Profil |
| `013_cycle.sql` | Privater Periodenplaner (Zyklus) |
| `014_intimacy.sql` | Privates Intim-Tagebuch |

Neue Schemaänderungen kommen als weitere nummerierte Dateien dazu. Sie sind so
geschrieben, dass die laufende App-Version damit weiter funktioniert. Deshalb
gilt: **erst das SQL ausführen, dann die neue App-Version ausrollen.** Sonst
startet die neue Version nicht, bis das Schema da ist.

Beim Start prüft die App, ob alle benötigten Tabellen und Spalten vorhanden und
für `webuser` lesbar sind. Fehlt etwas, bricht sie mit einer Liste der fehlenden
Teile ab (sichtbar in `docker compose logs app`).

Die App hängt im bestehenden Docker-Netzwerk `postgres_database` und erreicht
Postgres dort über den Containernamen (`DB_HOST` in der `.env`). Die
`pg_hba.conf` des Postgres-Containers muss Verbindungen aus diesem Netz für
`webuser` erlauben. Beim offiziellen Postgres-Image ist das standardmäßig so.

## 2. Konfiguration

```bash
cp .env.example .env
openssl rand -hex 48   # Ergebnis als SESSION_SECRET eintragen
```

| Variable | Bedeutung |
|---|---|
| `APP_PORT` | Port auf dem NAS, den der VPS über WireGuard anspricht |
| `SESSION_SECRET` | Zufallswert, mind. 32 Zeichen. Wird er geändert, werden alle abgemeldet |
| `COOKIE_SECURE` | `true` bei HTTPS über die Domain (Standard). `false` nur zum lokalen Testen über `http://` |
| `TRUST_PROXY` | Anzahl der Proxies vor der App, hier `1` (VPS) |
| `DB_HOST` | Name des Postgres-Containers im Netzwerk `postgres_database`. **Nicht** `localhost` |
| `DB_PORT` / `DB_NAME` | Standard `5432` / `heartplace_db` |
| `DB_USER` / `DB_PASSWORD` | `webuser` und dessen Passwort |
| `DB_SSL` | `true`, falls Postgres SSL erzwingt |

## 3. Starten

Auf dem NAS brauchst du nur zwei Dateien in einem Ordner: `docker-compose.yml` und `.env`.
Das fertige Image baut GitHub Actions bei jedem Push und lädt es nach
`ghcr.io/hakushiidev/heartplace` (für Intel/AMD und ARM).

```bash
mkdir -p /volume1/docker/heartplace && cd /volume1/docker/heartplace
curl -fsSLO https://raw.githubusercontent.com/hakushiidev/Heartplace/HEAD/docker-compose.yml
curl -fsSL  https://raw.githubusercontent.com/hakushiidev/Heartplace/HEAD/.env.example -o .env
# .env anpassen, dann:
sudo docker compose up -d
```

Prüfen: `curl http://<nas-ip>:8098/healthz` sollte `{"status":"ok"}` liefern.

### Automatische Updates

Der Container `heartplace_updater` (`docker:27-cli`) führt alle 5 Minuten
`docker compose pull` für die App aus. Gibt es ein neues `latest`-Image, startet er
nur die App damit neu (`--no-deps`) und räumt alte Images auf. Andere Container
auf dem NAS fasst er nicht an.

Ablauf eines Updates: Push auf den Standard-Branch → GitHub Actions testet und baut
→ neues `latest` auf ghcr.io → spätestens 5 Minuten später läuft es auf dem NAS.
Schlagen die Tests fehl, wird kein Image veröffentlicht.

Logs: `sudo docker logs heartplace_updater`

Der Updater liest `docker-compose.yml` und `.env` aus dem Projektordner (schreibgeschützt
eingebunden). Änderungen an der `.env` greifen also beim nächsten Durchlauf.

### Image ist privat?

Im Moment ist das Image öffentlich. Wird es privat, einmal auf dem NAS anmelden
(GitHub-Benutzername und ein Token mit `read:packages`):

```bash
sudo docker login ghcr.io
```

Der Updater bekommt die Login-Daten über `${HOME}/.docker`.

### Fotos speichern

Hochgeladene Bilder liegen nicht in der Datenbank, sondern als Dateien im
Container unter `/data/uploads`. Jedes Bild wird beim Hochladen verkleinert, als
WebP gespeichert und von Metadaten (z. B. GPS-Standort) befreit. Ausgeliefert
werden Bilder nur an die besitzende Person und, wenn sie geteilt sind, an deren
Partnerin oder Partner.

**Standard:** ein Docker-Volume `heartplace_uploads`. Es funktioniert ohne weitere
Einrichtung, liegt auf Synology aber im versteckten Docker-Bereich
(`/volume1/@docker/volumes/heartplace_uploads/_data`).

**Eigener Ordner** (z. B. für Hyper Backup): in der `.env`

```bash
UPLOAD_PATH=/volume1/docker/heartplace/uploads
```

setzen und den Ordner einmal anlegen. Die App läuft im Container als Benutzer mit
der ID 1000, der Ordner muss ihm gehören:

```bash
sudo mkdir -p /volume1/docker/heartplace/uploads
sudo chown -R 1000:1000 /volume1/docker/heartplace/uploads
```

Der Pfad muss absolut sein, damit auch der Updater ihn richtig einbindet. Ist der
Ordner nicht beschreibbar, startet die App nicht und nennt den Grund im Log.

### Selbst bauen (ohne Registry)

```bash
docker build -t ghcr.io/hakushiidev/heartplace:latest .
```

## 4. VPS-Reverse-Proxy

Der Proxy muss `X-Forwarded-For` und `X-Forwarded-Proto` setzen. Beispiel nginx:

```nginx
location / {
    proxy_pass http://10.0.0.2:8098;   # WireGuard-IP des NAS
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 300m;          # Foto-Upload: bis zu 20 Bilder à 15 MB
    proxy_read_timeout 1h;              # Live-Einkaufsliste (Server-Sent Events)
}
```

Die Einkaufsliste hält eine offene Verbindung (Server-Sent Events). Die App
sendet dafür `X-Accel-Buffering: no`, nginx puffert dann nicht. Andere Proxys
dürfen `text/event-stream` ebenfalls nicht puffern.

Zeitangaben (Kalender, Erinnerungen, „An diesem Tag“) richten sich nach
`APP_TIMEZONE` (Standard `Europe/Berlin`).

## Entwicklung

```bash
npm install
npm test   # braucht eine eigene Test-Datenbank, siehe test/auth.test.js
```

Tests laufen gegen eine echte PostgreSQL-Instanz. Das Schema legt dabei ein
Admin-Benutzer aus `db/*.sql` an, die App läuft als `webuser`. So prüfen die
Tests auch, ob die vergebenen Rechte reichen. Konfiguriert wird das über
`TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_NAME`, `TEST_DB_ADMIN_USER`,
`TEST_DB_ADMIN_PASSWORD`, `TEST_DB_USER` und `TEST_DB_PASSWORD`.
**Achtung:** Die Tabellen der Test-Datenbank werden dabei gelöscht.

## Sicherheit

- Passwörter werden mit bcrypt gehasht (Kostenfaktor 12)
- Sitzungen liegen in PostgreSQL und laufen über ein `httpOnly`-Cookie mit `SameSite=Lax`
- Alle Formulare sind gegen CSRF geschützt
- Login und Registrierung sind auf 10 Versuche pro 15 Minuten und IP begrenzt
- Security-Header kommen von helmet. Die Content-Security-Policy erlaubt zusätzlich
  nur Kartenkacheln von `tile.openstreetmap.org` und die Ortssuche über
  `nominatim.openstreetmap.org` (nur wenn du aktiv nach einem Ort suchst)
- Schriften und die Kartenbibliothek liefert die App selbst aus, ohne externe CDNs
