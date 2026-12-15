-- Heartplace – Aktivitäten, Unsere Welt, Paarprofil, Benachrichtigungen,
-- Archiv und Tags. Als Datenbank-Admin in heartplace_db ausführen.
-- Ändert keine bestehenden Inhalte; ergänzt nur Spalten und Tabellen.

BEGIN;

-- ---------- Archivieren und Wiederherstellen ----------
ALTER TABLE memories       ADD COLUMN archived_at timestamptz;
ALTER TABLE events         ADD COLUMN archived_at timestamptz;
ALTER TABLE date_ideas     ADD COLUMN archived_at timestamptz;
ALTER TABLE bucket_items   ADD COLUMN archived_at timestamptz;
ALTER TABLE wishlist_items ADD COLUMN archived_at timestamptz;
ALTER TABLE tasks          ADD COLUMN archived_at timestamptz;
ALTER TABLE trips          ADD COLUMN archived_at timestamptz;
ALTER TABLE gifts          ADD COLUMN archived_at timestamptz;
ALTER TABLE notes          ADD COLUMN archived_at timestamptz;
ALTER TABLE recipes        ADD COLUMN archived_at timestamptz;

-- Tags für alle Listenbereiche
CREATE TABLE item_tags (
  couple_id bigint NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  resource  text   NOT NULL,
  item_id   bigint NOT NULL,
  tag       text   NOT NULL,
  PRIMARY KEY (resource, item_id, tag)
);
CREATE INDEX item_tags_couple_idx ON item_tags (couple_id, tag);

-- ---------- Tagesfrage ----------
-- Die Frage eines Tages wird beim ersten Aufruf festgelegt.
CREATE TABLE daily_questions (
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  day         date        NOT NULL,
  question    text        NOT NULL,
  category    text        NOT NULL DEFAULT 'allgemein',
  revealed_at timestamptz,
  archived_at timestamptz,
  PRIMARY KEY (couple_id, day)
);

-- Eigene Fragen für Tagesfrage ('daily') und Quiz ('quiz')
CREATE TABLE custom_questions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text        NOT NULL DEFAULT 'daily',
  body       text        NOT NULL,
  category   text        NOT NULL DEFAULT 'allgemein',
  options    text[]      NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX custom_questions_couple_idx ON custom_questions (couple_id, kind);

-- ---------- Paar-Quiz ----------
CREATE TABLE quiz_rounds (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  category    text,
  questions   jsonb       NOT NULL,          -- [{ question, kind, options }]
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX quiz_rounds_couple_idx ON quiz_rounds (couple_id, created_at DESC);

CREATE TABLE quiz_answers (
  round_id   bigint      NOT NULL REFERENCES quiz_rounds (id) ON DELETE CASCADE,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  answers    jsonb       NOT NULL,          -- ["…", …] in Reihenfolge der Fragen
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (round_id, user_id)
);

-- ---------- Stimmung ----------
CREATE TABLE mood_entries (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mood       text        NOT NULL,
  note       text        NOT NULL DEFAULT '',
  day        date        NOT NULL,
  visibility visibility  NOT NULL DEFAULT 'shared',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mood_entries_user_idx ON mood_entries (user_id, created_at DESC);

-- Bisherige aktuelle Stimmungen übernehmen
INSERT INTO mood_entries (couple_id, user_id, mood, note, day, created_at)
SELECT u.couple_id, m.user_id, m.mood, m.note, (m.updated_at AT TIME ZONE 'Europe/Berlin')::date, m.updated_at
  FROM moods m JOIN users u ON u.id = m.user_id
 WHERE u.couple_id IS NOT NULL;

-- ---------- Liebesnachrichten ----------
ALTER TABLE love_notes
  ADD COLUMN visibility visibility  NOT NULL DEFAULT 'shared',
  ADD COLUMN sticker    text,
  ADD COLUMN send_at    timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN pinned     boolean     NOT NULL DEFAULT false,
  ADD COLUMN color      text        NOT NULL DEFAULT 'rose';
UPDATE love_notes SET send_at = created_at;

-- Favorit und Archiv sind persönlich
CREATE TABLE love_note_flags (
  note_id     bigint      NOT NULL REFERENCES love_notes (id) ON DELETE CASCADE,
  user_id     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  is_favorite boolean     NOT NULL DEFAULT false,
  archived_at timestamptz,
  PRIMARY KEY (note_id, user_id)
);

-- ---------- Nachrichtenglas ----------
CREATE TABLE jar_messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category   text        NOT NULL,
  body       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jar_messages_couple_idx ON jar_messages (couple_id, category);

-- ---------- Würdest du lieber / This or That ----------
CREATE TABLE choice_answers (
  couple_id    bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  game         text        NOT NULL,          -- 'wyr' | 'tot'
  question_key text        NOT NULL,
  user_id      bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  choice       smallint    NOT NULL,          -- 0 oder 1
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (couple_id, game, question_key, user_id)
);

-- ---------- Bingo ----------
CREATE TABLE bingo_templates (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      text        NOT NULL,
  cells      text[]      NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bingo_boards (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  size        smallint    NOT NULL,
  cells       text[]      NOT NULL,
  marked      smallint[]  NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

-- ---------- Entscheidungsrad ----------
CREATE TABLE wheels (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  options     text[]      NOT NULL,
  last_result text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Haustier ----------
CREATE TABLE pets (
  couple_id  bigint      PRIMARY KEY REFERENCES couples (id) ON DELETE CASCADE,
  name       text        NOT NULL,
  species    text        NOT NULL,
  color      text        NOT NULL,
  accessory  text        NOT NULL DEFAULT 'none',
  background text        NOT NULL DEFAULT 'meadow',
  updated_by bigint      REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pet_notes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  author_id  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Puzzle ----------
CREATE TABLE puzzles (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  motif       text,                           -- eingebautes Motiv
  media_id    bigint      REFERENCES media (id) ON DELETE CASCADE, -- oder ein Foto
  size        smallint    NOT NULL,
  state       smallint[]  NOT NULL,
  finished_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

-- ---------- Musik ----------
CREATE TABLE songs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  artist      text,
  url         text,
  image_id    bigint      REFERENCES media (id) ON DELETE SET NULL,
  description text        NOT NULL DEFAULT '',
  category    text,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Unsere Welt: Orte und Meilensteine ----------
CREATE TABLE places (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  address     text,
  latitude    double precision,
  longitude   double precision,
  visited_on  date,
  category    text,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE milestones (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  happened_on date        NOT NULL,
  kind        text,
  description text        NOT NULL DEFAULT '',
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Paarprofil ----------
ALTER TABLE couples
  ADD COLUMN name            text,
  ADD COLUMN description     text  NOT NULL DEFAULT '',
  ADD COLUMN avatar_media_id bigint REFERENCES media (id) ON DELETE SET NULL,
  ADD COLUMN banner_media_id bigint REFERENCES media (id) ON DELETE SET NULL,
  ADD COLUMN song_title      text,
  ADD COLUMN song_url        text,
  ADD COLUMN nicknames       jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ---------- Benachrichtigungen ----------
CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text        NOT NULL,
  title      text        NOT NULL,
  body       text        NOT NULL DEFAULT '',
  url        text,
  dedupe_key text,
  show_at    timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX notifications_user_idx ON notifications (user_id, show_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE
   ON item_tags, daily_questions, custom_questions, quiz_rounds, quiz_answers, mood_entries,
      love_note_flags, jar_messages, choice_answers, bingo_templates, bingo_boards, wheels,
      pets, pet_notes, puzzles, songs, places, milestones, notifications
   TO webuser;

COMMIT;
