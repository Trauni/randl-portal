-- #644/#611: Lieferschein in Lexware aus dem Fahrer-Beleg (Entwurf), Status am Beleg (#519).
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.

SET NAMES utf8mb4;

ALTER TABLE fahrer_beleg
  ADD COLUMN IF NOT EXISTS lexware_id           VARCHAR(40)  NULL COMMENT 'Lexware-ID des Lieferschein-Entwurfs (#644); gesetzt = an Lexware übergeben' AFTER storno_ereignis_id,
  ADD COLUMN IF NOT EXISTS lexware_am           DATETIME     NULL COMMENT 'wann übergeben' AFTER lexware_id,
  ADD COLUMN IF NOT EXISTS lexware_von          VARCHAR(120) NULL COMMENT 'wer übergeben hat (Portal-Login)' AFTER lexware_am,
  ADD COLUMN IF NOT EXISTS lexware_fehler       VARCHAR(500) NULL COMMENT 'letzter Fehler beim Übergeben, NULL nach Erfolg' AFTER lexware_von,
  ADD COLUMN IF NOT EXISTS lexware_fehler_am    DATETIME     NULL AFTER lexware_fehler,
  ADD COLUMN IF NOT EXISTS lexware_sperre       DATETIME     NULL COMMENT 'Übergabe läuft (gegen doppeltes Anlegen), nach 2 Minuten verfallen' AFTER lexware_fehler_am,
  ADD COLUMN IF NOT EXISTS bestellung_fertig_am DATETIME     NULL COMMENT 'Shop-Bestellung danach auf fertig gesetzt (#644)' AFTER lexware_sperre,
  ADD COLUMN IF NOT EXISTS bestellung_fehler    VARCHAR(300) NULL COMMENT 'Fehler beim Fertigsetzen der Shop-Bestellung' AFTER bestellung_fertig_am;
