# Heartspace

Beziehungs-Web-App. Aktueller Stand: Registrierung, Anmeldung und Abmeldung.

**Stack:** Node.js 22 (Express 5, EJS), PostgreSQL, Docker.

## Architektur

```
Browser ──HTTPS──▶ VPS (Reverse-Proxy, TLS) ──WireGuard──▶ NAS: heartspace-app :3000 ──▶ PostgreSQL (NAS)
```

## 1. Datenbank vorbereiten (einmalig)

Als Postgres-Admin auf dem NAS ausführen. `webuser` muss Eigentümer der
Datenbank sein (oder `CREATE`-Rechte auf das Schema `public` haben), weil die
App ihre Tabellen beim Start selbst anlegt bzw. migriert.

```sql
CREATE ROLE webuser LOGIN PASSWORD 'dein-db-passwort';   -- falls noch nicht vorhanden
CREATE DATABASE heartspace OWNER webuser;
```

Existiert die Datenbank schon und gehört einem anderen Nutzer:

```sql
\c heartspace
GRANT CONNECT ON DATABASE heartspace TO webuser;
GRANT USAGE, CREATE ON SCHEMA public TO webuser;
```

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
| `DB_PORT` / `DB_NAME` | Standard `5432` / `heartspace` |
| `DB_USER` / `DB_PASSWORD` | `webuser` und dessen Passwort |
| `DB_SSL` | `true`, falls Postgres SSL erzwingt |

## 3. Starten

```bash
docker compose up -d --build
```

Mit eigener Postgres-Instanz im selben Stack (dann `DB_HOST=db` setzen):

```bash
docker compose --profile db up -d --build
```

Prüfen: `curl http://<nas-ip>:3000/healthz` sollte `{"status":"ok"}` liefern.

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
npm test   # braucht eine leere Test-Datenbank, siehe test/auth.test.js
```

Tests laufen gegen eine echte PostgreSQL-Instanz. Konfiguriert wird sie über
`TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_NAME`, `TEST_DB_USER` und `TEST_DB_PASSWORD`.

## Sicherheit (Stand jetzt)

- Passwörter werden mit bcrypt gehasht (Kostenfaktor 12)
- Sitzungen liegen in PostgreSQL und laufen über ein `httpOnly`-Cookie mit `SameSite=Lax`
- Alle Formulare sind gegen CSRF geschützt
- Login und Registrierung sind auf 10 Versuche pro 15 Minuten und IP begrenzt
- Security-Header kommen von helmet
