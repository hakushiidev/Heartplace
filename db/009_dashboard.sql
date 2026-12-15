-- Heartplace – Dashboard, Stimmung, Liebesnachrichten, Tagesfrage
BEGIN;

-- Widget-Anordnung pro Person
CREATE TABLE dashboard_layouts (
  user_id    bigint      PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  layout     jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE moods (
  user_id    bigint      PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  mood       text        NOT NULL,
  note       text        NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE love_notes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  author_id  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body       text        NOT NULL,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX love_notes_couple_idx ON love_notes (couple_id, created_at DESC);

CREATE TABLE daily_answers (
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  day        date        NOT NULL,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  answer     text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (couple_id, day, user_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE
   ON dashboard_layouts, moods, love_notes, daily_answers
   TO webuser;

COMMIT;
