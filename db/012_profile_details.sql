-- Heartplace – Steckbrief im Profil (Geschlecht, Sexualität, Hobbys, Lieblingsdinge …)
-- Als Datenbank-Admin in heartplace_db ausführen. Ändert keine bestehenden Inhalte.

BEGIN;

ALTER TABLE users
  ADD COLUMN profile              jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN profile_completed_at timestamptz;

COMMIT;
