-- Heartplace – privater Periodenplaner (Zyklus).
-- Als Datenbank-Admin in heartplace_db ausführen. Ändert keine bestehenden
-- Inhalte; ergänzt nur zwei Tabellen. Alle Einträge gehören genau einem
-- Konto (user_id) und werden mit dem Konto gelöscht.

BEGIN;

-- Dokumentierte Perioden: Beginn und (optional) Ende
CREATE TABLE cycle_periods (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  start_date date        NOT NULL,
  end_date   date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date),
  UNIQUE (user_id, start_date)
);

-- Freiwillige Tagesangaben: Blutungsstärke, Stimmung, Beschwerden, Notiz
CREATE TABLE cycle_days (
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day        date        NOT NULL,
  flow       text        CHECK (flow IN ('light', 'medium', 'heavy')),
  mood       text,
  symptoms   text[]      NOT NULL DEFAULT '{}',
  note       text        NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON cycle_periods, cycle_days TO webuser;

COMMIT;
