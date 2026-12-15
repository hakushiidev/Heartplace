-- Heartplace – Fotogalerie und Alben
BEGIN;

CREATE TABLE albums (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id      bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name           text        NOT NULL,
  description    text        NOT NULL DEFAULT '',
  category       text,
  cover_photo_id bigint,
  visibility     visibility  NOT NULL DEFAULT 'shared',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE photos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  couple_id   bigint      NOT NULL REFERENCES couples (id) ON DELETE CASCADE,
  created_by  bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  media_id    bigint      NOT NULL REFERENCES media (id) ON DELETE CASCADE,
  album_id    bigint      REFERENCES albums (id) ON DELETE SET NULL,
  caption     text        NOT NULL DEFAULT '',
  category    text,
  taken_at    timestamptz NOT NULL DEFAULT now(),
  is_favorite boolean     NOT NULL DEFAULT false,
  visibility  visibility  NOT NULL DEFAULT 'shared',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX photos_couple_taken_idx ON photos (couple_id, taken_at DESC);
CREATE INDEX photos_album_idx ON photos (album_id);

ALTER TABLE albums
  ADD CONSTRAINT albums_cover_photo_fk FOREIGN KEY (cover_photo_id) REFERENCES photos (id) ON DELETE SET NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON albums, photos TO webuser;

COMMIT;
