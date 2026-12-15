-- Heartplace – Gemeinsame Grundlagen für alle Inhaltsbereiche
-- Als Datenbank-Admin in heartplace_db ausführen.

BEGIN;

-- Paare merken sich ihre beiden Mitglieder. Beim Trennen bleibt das Paar mit
-- allen Inhalten erhalten (dissolved_at); verbinden sich dieselben zwei
-- Personen erneut, ist alles wieder da.
ALTER TABLE couples
  ADD COLUMN user_a_id     bigint REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN user_b_id     bigint REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN dissolved_at  timestamptz,
  ADD COLUMN together_since date;

UPDATE couples c
   SET user_a_id = s.a, user_b_id = s.b
  FROM (SELECT couple_id, min(id) AS a, max(id) AS b
          FROM users WHERE couple_id IS NOT NULL GROUP BY couple_id) s
 WHERE s.couple_id = c.id;

GRANT UPDATE ON couples TO webuser;

-- Mehrere Bilder an einem Inhalt (Erinnerung, Date, Reise, Zeitkapsel …)
CREATE TABLE attachments (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  resource   text        NOT NULL,
  item_id    bigint      NOT NULL,
  media_id   bigint      NOT NULL REFERENCES media (id) ON DELETE CASCADE,
  position   integer     NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_item_idx ON attachments (resource, item_id);

-- Kommentare (Fotos, Termine)
CREATE TABLE comments (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  resource   text        NOT NULL,
  item_id    bigint      NOT NULL,
  author_id  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_item_idx ON comments (resource, item_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON attachments, comments TO webuser;

COMMIT;
