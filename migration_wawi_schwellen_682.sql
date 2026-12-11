-- Warenwirtschaft (#682, PR 5): Schwellen (Mindest- und Meldebestand) und Warnungen bei Minderbestand.
-- Nur additiv: drei neue Tabellen. Ändert und löscht nichts, kein Fremdschlüssel auf fahrer_* oder gas_artikel.
-- Mehrfach ausführbar.

-- Einzelwert je Artikel und Lagerort (HANDOFF 6.5). Leer = Vorgabe der Artikelgruppe gilt.
CREATE TABLE IF NOT EXISTS lager_schwelle (
  artikel_id    INT           NOT NULL COMMENT 'gas_artikel.id, als Wert',
  lager_ort_id  INT           NOT NULL,
  mindest       DECIMAL(10,2) NULL,
  melde         DECIMAL(10,2) NULL,
  geaendert_von VARCHAR(120)  NULL,
  geaendert_am  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (artikel_id, lager_ort_id),
  CONSTRAINT fk_lager_schwelle_ort FOREIGN KEY (lager_ort_id) REFERENCES lager_ort(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Vorgabe je Artikelgruppe (oder Sparte) und Lagerort; gilt für alle Artikel darunter ohne Einzelwert.
CREATE TABLE IF NOT EXISTS lager_schwelle_gruppe (
  gruppe_id     INT           NOT NULL COMMENT 'artikel_gruppe.id, als Wert',
  lager_ort_id  INT           NOT NULL,
  mindest       DECIMAL(10,2) NULL,
  melde         DECIMAL(10,2) NULL,
  geaendert_von VARCHAR(120)  NULL,
  geaendert_am  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (gruppe_id, lager_ort_id),
  CONSTRAINT fk_lager_schwelle_gruppe_ort FOREIGN KEY (lager_ort_id) REFERENCES lager_ort(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Eine offene Zeile (erledigt_am leer) je Artikel und Ort = eine Unterschreitung, einmal gemeldet.
CREATE TABLE IF NOT EXISTS lager_warnung (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  artikel_id    INT           NOT NULL,
  lager_ort_id  INT           NOT NULL,
  stufe         ENUM('melde','mindest') NOT NULL,
  verfuegbar    DECIMAL(10,2) NULL COMMENT 'beim letzten Stufenwechsel',
  seit          DATETIME      NOT NULL,
  gemeldet_am   DATETIME      NULL COMMENT 'Mitteilung verschickt (nur mit Schalter warnen)',
  erledigt_am   DATETIME      NULL,
  KEY idx_lager_warnung_offen (erledigt_am, lager_ort_id, artikel_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
