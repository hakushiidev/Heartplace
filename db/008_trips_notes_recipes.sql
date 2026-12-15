-- Heartplace – Reisen, Notizen, Rezepte
BEGIN;

CREATE TABLE trips (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  starts_on   date,
  ends_on     date,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- kind: destination | stay | activity
CREATE TABLE trip_entries (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_id    bigint      NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  kind       text        NOT NULL,
  title      text        NOT NULL,
  entry_date date,
  details    text        NOT NULL DEFAULT '',
  url        text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_entries_trip_idx ON trip_entries (trip_id);

CREATE TABLE trip_packing (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  trip_id    bigint      NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  label      text        NOT NULL,
  packed     boolean     NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_packing_trip_idx ON trip_packing (trip_id);

CREATE TABLE notes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  updated_by  bigint      REFERENCES users (id) ON DELETE SET NULL,
  title       text        NOT NULL,
  body        text        NOT NULL DEFAULT '',
  category    text,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recipes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id    bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by   bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        text        NOT NULL,
  description  text        NOT NULL DEFAULT '',
  image_id     bigint      REFERENCES media (id) ON DELETE SET NULL,
  ingredients  text[]      NOT NULL DEFAULT '{}',
  steps        text[]      NOT NULL DEFAULT '{}',
  prep_minutes integer,
  category     text,
  is_favorite  boolean     NOT NULL DEFAULT false,
  visibility   visibility  NOT NULL DEFAULT 'shared',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE
   ON trips, trip_entries, trip_packing, notes, recipes
   TO webuser;

COMMIT;
