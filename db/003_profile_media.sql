-- Heartplace – Profil, Einstellungen, Medien und Sichtbarkeit
-- Als Datenbank-Admin in heartplace_db ausführen.
-- Abwärtskompatibel: kann vor dem App-Update ausgeführt werden.

BEGIN;

-- Sichtbarkeit von Inhalten (wird ab den nächsten Ausbaustufen überall genutzt)
--   shared   = für beide sichtbar
--   private  = nur für die erstellende Person
--   surprise = für die erstellende Person, vor der Partnerin/dem Partner verborgen
CREATE TYPE visibility AS ENUM ('shared', 'private', 'surprise');

-- Hochgeladene Bilder; die Dateien liegen im Upload-Ordner auf dem NAS
CREATE TABLE media (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose     text        NOT NULL,            -- z. B. 'avatar', 'photo'
  storage_key text        NOT NULL UNIQUE,     -- Dateipfad relativ zum Upload-Ordner (ohne Größe)
  variants    text[]      NOT NULL,            -- vorhandene Größen, z. B. {256} oder {400,1600}
  width       integer     NOT NULL,
  height      integer     NOT NULL,
  bytes       integer     NOT NULL,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX media_owner_id_idx ON media (owner_id);

-- Profil und persönliche Einstellungen
ALTER TABLE users
  ADD COLUMN bio             text  NOT NULL DEFAULT '',
  ADD COLUMN avatar_media_id bigint REFERENCES media (id) ON DELETE SET NULL,
  ADD COLUMN settings        jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Rechte für den App-Benutzer
GRANT SELECT, INSERT, UPDATE, DELETE ON media TO webuser;

COMMIT;
