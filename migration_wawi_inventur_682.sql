-- Warenwirtschaft (#682, PR 7): Inventur je Lagerort als eigener Datensatz (Kopf und Zeilen), Rhythmus je Lagerort.
-- Nur additiv: zwei neue Tabellen, eine neue Spalte an lager_ort, Vorbelegung des Rhythmus für Widmann (nur wenn leer).
-- Kein Fremdschlüssel auf fahrer_* oder gas_artikel. Mehrfach ausführbar.

-- Eine gebuchte Inventur. Die Bewegungen stehen wie bisher in lager_bewegung (art = inventur, gleiche vorgang_id).
CREATE TABLE IF NOT EXISTS lager_inventur (
  id            INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  vorgang_id    CHAR(36)     NOT NULL COMMENT 'wie lager_bewegung.vorgang_id',
  lager_ort_id  INT          NOT NULL,
  wirksam_am    DATETIME     NOT NULL,
  gezaehlt_von  VARCHAR(120) NULL,
  notiz         VARCHAR(500) NULL,
  positionen    INT          NOT NULL DEFAULT 0 COMMENT 'gezählte Zeilen (Artikel und Zustand)',
  differenzen   INT          NOT NULL DEFAULT 0 COMMENT 'davon mit Differenz zum Soll',
  von_id        INT          NULL,
  von_name      VARCHAR(255) NULL,
  erstellt_am   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_lager_inventur_vorgang (vorgang_id),
  KEY idx_lager_inventur_ort (lager_ort_id, wirksam_am),
  CONSTRAINT fk_lager_inventur_ort FOREIGN KEY (lager_ort_id) REFERENCES lager_ort (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Je gezähltem Artikel und Zustand: Soll, gezählt, Differenz. Mindest und reserviert als Stand der Zählung
-- (wie die Widmann-Zählung: spätere Änderungen an den Schwellen verfälschen alte Inventuren nicht).
CREATE TABLE IF NOT EXISTS lager_inventur_zeile (
  id            INT           NOT NULL AUTO_INCREMENT PRIMARY KEY,
  inventur_id   INT           NOT NULL,
  artikel_id    INT           NOT NULL COMMENT 'gas_artikel.id, als Wert',
  artikel_nr    VARCHAR(16)   NOT NULL,
  zustand       ENUM('voll','leer','stueck') NOT NULL,
  soll          DECIMAL(10,2) NOT NULL,
  gezaehlt      DECIMAL(10,2) NOT NULL,
  differenz     DECIMAL(10,2) NOT NULL,
  reserviert    DECIMAL(10,2) NULL COMMENT 'davon reserviert, nur wenn bei der Zählung angegeben',
  mindest       DECIMAL(10,2) NULL COMMENT 'Mindestbestand am Ort zum Zeitpunkt der Zählung',
  grund         VARCHAR(200)  NULL,
  KEY idx_lager_inventur_zeile_inventur (inventur_id),
  KEY idx_lager_inventur_zeile_artikel (artikel_id),
  CONSTRAINT fk_lager_inventur_zeile_inventur FOREIGN KEY (inventur_id) REFERENCES lager_inventur (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rhythmus: alle wie viele Tage gezählt werden soll. Leer = kein Rhythmus, nie „überfällig“.
ALTER TABLE lager_ort ADD COLUMN IF NOT EXISTS inventur_tage SMALLINT NULL COMMENT 'Inventur alle n Tage, leer = ohne Rhythmus' AFTER gezaehlt_von;

-- Widmann wird bisher jede Woche (mittwochs) gezählt
UPDATE lager_ort SET inventur_tage = 7 WHERE schluessel = 'widmann' AND inventur_tage IS NULL;
