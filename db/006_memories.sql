-- Heartplace – Erinnerungen und Zeitkapseln
BEGIN;

CREATE TABLE memories (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id     bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title         text        NOT NULL,
  description   text        NOT NULL DEFAULT '',
  happened_on   date        NOT NULL,
  happened_time time,
  location      text,
  category      text,
  is_highlight  boolean     NOT NULL DEFAULT false,
  is_favorite   boolean     NOT NULL DEFAULT false,
  visibility    visibility  NOT NULL DEFAULT 'shared',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memories_couple_date_idx ON memories (couple_id, happened_on DESC);

-- recipient_id NULL = für beide
CREATE TABLE time_capsules (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id    bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by   bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipient_id bigint      REFERENCES users (id) ON DELETE CASCADE,
  title        text        NOT NULL,
  message      text        NOT NULL DEFAULT '',
  open_on      date        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON memories, time_capsules TO webuser;

COMMIT;
