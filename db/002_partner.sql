-- Heartplace – Partner-Verbindung
-- Als Datenbank-Admin in heartplace_db ausführen.
-- Abwärtskompatibel: kann vor dem App-Update ausgeführt werden.

BEGIN;

-- Ein Paar (zwei verbundene Benutzer)
CREATE TABLE couples (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Zu welchem Paar ein Benutzer gehört (NULL = nicht verbunden)
ALTER TABLE users
  ADD COLUMN couple_id bigint REFERENCES couples (id) ON DELETE SET NULL;

CREATE INDEX users_couple_id_idx ON users (couple_id);

-- Offene Einladungscodes, höchstens einer pro Benutzer
CREATE TABLE couple_invites (
  code       text        PRIMARY KEY,
  inviter_id bigint      NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

-- Rechte für den App-Benutzer
GRANT SELECT, INSERT, DELETE         ON couples        TO webuser;
GRANT SELECT, INSERT, UPDATE, DELETE ON couple_invites TO webuser;

COMMIT;
