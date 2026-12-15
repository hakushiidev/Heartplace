-- Heartplace – Grundschema
-- Als Datenbank-Admin ausführen, z. B.:
--   psql -h <nas-ip> -U <admin> -d heartplace_db -f db/001_init.sql
-- Die App selbst legt keine Tabellen an. webuser darf nur lesen und schreiben.

BEGIN;

-- Benutzerkonten
CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text        NOT NULL,
  display_name  text        NOT NULL,
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

-- E-Mail wird klein geschrieben gespeichert; der Index erzwingt Eindeutigkeit
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Sitzungen (Format von connect-pg-simple)
CREATE TABLE user_sessions (
  sid    varchar      NOT NULL PRIMARY KEY,
  sess   json         NOT NULL,
  expire timestamp(6) NOT NULL
);

CREATE INDEX user_sessions_expire_idx ON user_sessions (expire);

-- Rechte für den App-Benutzer
GRANT USAGE ON SCHEMA public TO webuser;
GRANT SELECT, INSERT, UPDATE         ON users         TO webuser;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_sessions TO webuser;

COMMIT;
