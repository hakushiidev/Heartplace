-- Heartplace – Konto löschen
-- Als Datenbank-Admin in heartplace_db ausführen.
-- Alle eigenen Inhalte hängen per ON DELETE CASCADE am Benutzer und werden
-- dabei mitgelöscht; Verweise aus Inhalten des Partners werden geleert.

GRANT DELETE ON users TO webuser;
