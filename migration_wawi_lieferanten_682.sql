-- Warenwirtschaft (#682): Lieferanten aus Lexware (nur gelesen) und Hauptlieferant je Artikel für den Bestellvorschlag.
CREATE TABLE IF NOT EXISTS lieferant (
  id              INT           NOT NULL AUTO_INCREMENT PRIMARY KEY,
  lexware_id      CHAR(36)      NOT NULL COMMENT 'Lexware-Kontakt (Rolle Lieferant)',
  nummer          VARCHAR(20)   NULL     COMMENT 'Lieferantennummer in Lexware',
  name            VARCHAR(200)  NOT NULL,
  aktiv           TINYINT(1)    NOT NULL DEFAULT 1 COMMENT '0 = in Lexware archiviert oder nicht mehr Lieferant',
  abgeglichen_am  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_lieferant_lexware (lexware_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE gas_artikel
  ADD COLUMN IF NOT EXISTS lieferant_id INT NULL COMMENT 'Hauptlieferant (lieferant.id), Warenwirtschaft #682';
