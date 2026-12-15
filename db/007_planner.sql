-- Heartplace – Planer: Kalender, Dates, Listen, Aufgaben, Geschenke
BEGIN;

-- Termine in Ortszeit (APP_TIMEZONE, Standard Europe/Berlin)
-- recurrence: none | daily | weekly | monthly | yearly
CREATE TABLE events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id        bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by       bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title            text        NOT NULL,
  description      text        NOT NULL DEFAULT '',
  category         text        NOT NULL DEFAULT 'termin',
  start_date       date        NOT NULL,
  start_time       time,
  end_time         time,
  recurrence       text        NOT NULL DEFAULT 'none',
  recurrence_until date,
  reminder_minutes integer,
  visibility       visibility  NOT NULL DEFAULT 'shared',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_couple_idx ON events (couple_id, start_date);

CREATE TABLE date_ideas (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id    bigint        NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by   bigint        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        text          NOT NULL,
  description  text          NOT NULL DEFAULT '',
  planned_on   date,
  planned_time time,
  location     text,
  budget       numeric(10,2),
  status       text          NOT NULL DEFAULT 'idea',
  is_favorite  boolean       NOT NULL DEFAULT false,
  visibility   visibility    NOT NULL DEFAULT 'shared',
  created_at   timestamptz   NOT NULL DEFAULT now(),
  updated_at   timestamptz   NOT NULL DEFAULT now()
);

CREATE TABLE bucket_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  category    text,
  priority    smallint    NOT NULL DEFAULT 2,
  image_id    bigint      REFERENCES media (id) ON DELETE SET NULL,
  status      text        NOT NULL DEFAULT 'open',
  done_at     timestamptz,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wishlist_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  image_id    bigint      REFERENCES media (id) ON DELETE SET NULL,
  url         text,
  category    text,
  priority    smallint    NOT NULL DEFAULT 2,
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shopping_items (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id  bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text        NOT NULL,
  quantity   text        NOT NULL DEFAULT '',
  category   text,
  done       boolean     NOT NULL DEFAULT false,
  done_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shopping_items_couple_idx ON shopping_items (couple_id, done);

CREATE TABLE tasks (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       text        NOT NULL,
  description text        NOT NULL DEFAULT '',
  assignee_id bigint      REFERENCES users (id) ON DELETE SET NULL,
  due_on      date,
  priority    smallint    NOT NULL DEFAULT 2,
  status      text        NOT NULL DEFAULT 'open',
  done_at     timestamptz,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gifts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id    bigint        NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by   bigint        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        text          NOT NULL,
  description  text          NOT NULL DEFAULT '',
  image_id     bigint        REFERENCES media (id) ON DELETE SET NULL,
  url          text,
  occasion     text,
  budget       numeric(10,2),
  recipient_id bigint        REFERENCES users (id) ON DELETE SET NULL,
  status       text          NOT NULL DEFAULT 'idea',
  is_favorite  boolean       NOT NULL DEFAULT false,
  visibility   visibility    NOT NULL DEFAULT 'surprise',
  created_at   timestamptz   NOT NULL DEFAULT now(),
  updated_at   timestamptz   NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE
   ON events, date_ideas, bucket_items, wishlist_items, shopping_items, tasks, gifts
   TO webuser;

COMMIT;
