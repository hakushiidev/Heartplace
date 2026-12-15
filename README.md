# Heartplace

Beziehungs-Web-App. Aktueller Stand: Registrierung, Anmeldung und Abmeldung.

**Stack:** Node.js 22 (Express 5, EJS), PostgreSQL, Docker.

## Architektur

```
Browser ──HTTPS──▶ VPS (Reverse-Proxy, TLS) ──WireGuard──▶ NAS: heartplace-app :3000 ──▶ PostgreSQL (NAS)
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

Spätere Schemaänderungen kommen als neue, fortlaufend nummerierte Dateien
(`db/002_….sql` usw.) dazu und werden ebenfalls von dir als Admin ausgeführt.

Beim Start prüft die App, ob alle benötigten Tabellen und Spalten vorhanden und
für `webuser` lesbar sind. Fehlt etwas, bricht sie mit einer Liste der fehlenden
Teile ab (sichtbar in `docker compose logs app`).

Läuft Postgres nicht im selben Docker-Netz, muss es auf der NAS-IP lauschen
(`listen_addresses`) und `pg_hba.conf` muss Verbindungen aus dem Docker-Netz
(z. B. `172.16.0.0/12`) für `webuser` erlauben.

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
| `DB_HOST` | IP der Datenbank auf dem NAS. **Nicht** `localhost` |
| `DB_PORT` / `DB_NAME` | Standard `5432` / `heartplace_db` |
| `DB_USER` / `DB_PASSWORD` | `webuser` und dessen Passwort |
| `DB_SSL` | `true`, falls Postgres SSL erzwingt |

## 3. Starten

Auf dem NAS brauchst du nur zwei Dateien in einem Ordner: `compose.yaml` und `.env`.
Das fertige Image baut GitHub Actions bei jedem Push und lädt es nach
`ghcr.io/hakushiidev/heartplace` (für Intel/AMD und ARM).

```bash
mkdir -p /volume1/docker/heartplace && cd /volume1/docker/heartplace
curl -fsSLO https://raw.githubusercontent.com/hakushiidev/Heartplace/HEAD/compose.yaml
curl -fsSL  https://raw.githubusercontent.com/hakushiidev/Heartplace/HEAD/.env.example -o .env
# .env anpassen, dann:
sudo docker compose up -d
```

Prüfen: `curl http://<nas-ip>:3000/healthz` sollte `{"status":"ok"}` liefern.

### Automatische Updates

Der Container `heartplace-watchtower` ([nickfedor/watchtower](https://github.com/nicholas-fedor/watchtower),
gepflegter Fork des archivierten containrrr/watchtower) prüft alle 5 Minuten, ob es
ein neues `latest`-Image gibt. Wenn ja, lädt er es, startet die App damit neu und
löscht das alte Image. Er fasst nur Container mit dem Label
`com.centurylinklabs.watchtower.enable=true` an, also keine anderen Container auf dem NAS.

Ablauf eines Updates: Push auf den Standard-Branch → GitHub Actions testet und baut
→ neues `latest` auf ghcr.io → spätestens 5 Minuten später läuft es auf dem NAS.
Schlagen die Tests fehl, wird kein Image veröffentlicht.

Logs: `sudo docker logs heartplace-watchtower`

### Image ist privat?

Das erste von GitHub veröffentlichte Paket kann privat sein. Dann gilt eins von beiden:

- **Öffentlich machen** (einfachste Lösung, der Code ist ohnehin öffentlich): auf GitHub
  unter Profil → Packages → `heartplace` → Package settings → Change visibility → Public.
- **Oder anmelden:** `sudo docker login ghcr.io` mit GitHub-Benutzername und einem Token
  mit `read:packages`. Dem Watchtower dann zusätzlich die Login-Daten geben:
  `- /root/.docker/config.json:/config.json:ro` unter `volumes`.

### Selbst bauen (ohne Registry)

```bash
docker build -t ghcr.io/hakushiidev/heartplace:latest .
```

## 4. VPS-Reverse-Proxy

Der Proxy muss `X-Forwarded-For` und `X-Forwarded-Proto` setzen. Beispiel nginx:

```nginx
location / {
    proxy_pass http://10.0.0.2:3000;   # WireGuard-IP des NAS
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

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

## Sicherheit (Stand jetzt)

- Passwörter werden mit bcrypt gehasht (Kostenfaktor 12)
- Sitzungen liegen in PostgreSQL und laufen über ein `httpOnly`-Cookie mit `SameSite=Lax`
- Alle Formulare sind gegen CSRF geschützt
- Login und Registrierung sind auf 10 Versuche pro 15 Minuten und IP begrenzt
- Security-Header kommen von helmet
