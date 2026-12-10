-- #669: Büro-Korrektur und Storno eines Fahrer-Lieferscheins vor der Übergabe an Lexware.
-- Der vom Kunden unterschriebene Stand (geliefert, leergut) bleibt unverändert; die Korrektur steht daneben.
-- Ohne AFTER an fahrer_beleg: deploy.sh spielt alphabetisch ein, diese Datei kommt vor der von #644.
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.

SET NAMES utf8mb4;

ALTER TABLE fahrer_beleg_position
  ADD COLUMN IF NOT EXISTS geliefert_korr DECIMAL(8,2) NULL COMMENT 'Büro-Korrektur (#669), sonst NULL' AFTER leergut,
  ADD COLUMN IF NOT EXISTS leergut_korr   DECIMAL(8,2) NULL COMMENT 'Büro-Korrektur (#669), sonst NULL' AFTER geliefert_korr;

ALTER TABLE fahrer_beleg
  ADD COLUMN IF NOT EXISTS korrigiert_am   DATETIME     NULL COMMENT 'letzte Büro-Korrektur (#669)',
  ADD COLUMN IF NOT EXISTS korrigiert_von  VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS korrektur_grund VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS storno_von      VARCHAR(120) NULL COMMENT 'Storno im Büro: Portal-Login (#669)';

CREATE TABLE IF NOT EXISTS fahrer_beleg_korrektur (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  ls_nummer   VARCHAR(20)  NOT NULL,
  art         VARCHAR(12)  NOT NULL COMMENT 'korrektur oder storno',
  am          DATETIME     NOT NULL,
  von         VARCHAR(120) NULL,
  grund       VARCHAR(500) NOT NULL,
  aenderungen TEXT         NULL COMMENT 'JSON: [{ artikelNr, bezeichnung, vorher: {geliefert, leergut}, nachher: {…} }]',
  KEY idx_fahrer_beleg_korrektur_ls (ls_nummer, am),
  CONSTRAINT fk_fahrer_beleg_korrektur_ls FOREIGN KEY (ls_nummer) REFERENCES fahrer_beleg(ls_nummer) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
