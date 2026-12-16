-- Heartplace – privates Intim-Tagebuch (Selbstbefriedigung, Sex, Lust).
-- Als Datenbank-Admin in heartplace_db ausführen. Ändert keine bestehenden
-- Inhalte; ergänzt nur zwei Tabellen. Alle Einträge gehören genau einem
-- Konto (user_id), sind nur für dieses Konto sichtbar und werden mit dem
-- Konto gelöscht. Der Libido-Selbsttest speichert nichts in der Datenbank.

BEGIN;

-- Einzelne Ereignisse: Selbstbefriedigung (solo) oder Sex (sex)
CREATE TABLE intimacy_entries (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day        date        NOT NULL,
  kind       text        NOT NULL CHECK (kind IN ('solo', 'sex')),
  at_time    time,
  rating     smallint    CHECK (rating BETWEEN 1 AND 5),
  note       text        NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intimacy_entries_user_day ON intimacy_entries (user_id, day);

-- Lust/Libido pro Tag (1 = keine … 5 = sehr stark)
CREATE TABLE intimacy_libido (
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day        date        NOT NULL,
  level      smallint    NOT NULL CHECK (level BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON intimacy_entries, intimacy_libido TO webuser;

COMMIT;
