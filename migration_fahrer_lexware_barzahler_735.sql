-- #735: Lieferschein eines Barzahlers geht nur nach Rückfrage an Lexware. Merken, dass die Rückfrage bestätigt wurde
-- (wer und wann steht schon in lexware_von und lexware_am).
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.

SET NAMES utf8mb4;

ALTER TABLE fahrer_beleg
  ADD COLUMN IF NOT EXISTS lexware_barzahler ENUM('ja','unbekannt') NULL COMMENT 'Rückfrage vor der Übergabe bestätigt (#735): Kunde war Barzahler, oder das war nicht feststellbar; NULL = keine Rückfrage nötig' AFTER lexware_von;
