-- Warenwirtschaft (#682, PR 1): Schalter, Lagerorte, Buchungsjournal, Spalte „Bestand führen“ am Artikel.
-- Nur additiv: legt neue Tabellen an und eine neue, leere Spalte an gas_artikel. Ändert und löscht nichts.
-- Keine Fremdschlüssel auf gas_artikel oder fahrer_*: Artikel, Ladebasen und Geräte werden als Wert gemerkt.
-- Mehrfach ausführbar.

-- Schalter, Aufbau wie fahrer_einstellung. Fehlender Schlüssel = Standard aus dem Code (src/utils/wawiRegeln.js).
CREATE TABLE IF NOT EXISTS wawi_einstellung (
  schluessel    VARCHAR(60)  NOT NULL PRIMARY KEY,
  wert          TEXT         NULL,
  geaendert_von VARCHAR(120) NULL,
  geaendert_am  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO wawi_einstellung (schluessel, wert, geaendert_von) VALUES
  ('aktiv', '0', 'Migration'),
  ('buchen_auto', '0', 'Migration'),
  ('reservieren_auto', '0', 'Migration'),
  ('warnen', '0', 'Migration');

-- Lagerorte. art: lager, aussenlager, fahrzeug (mit eigenem Bestand), lieferant (Ladebasis beim Lieferanten,
-- ohne eigenen Bestand), zaehler („Beim Kunden“, „Beim Füllen“). gezaehlt_am: letzte Inventur; leer = noch nicht gezählt.
CREATE TABLE IF NOT EXISTS lager_ort (
  id               INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  schluessel       VARCHAR(40)  NOT NULL,
  name             VARCHAR(80)  NOT NULL,
  art              ENUM('lager','aussenlager','fahrzeug','lieferant','zaehler') NOT NULL DEFAULT 'lager',
  sparte_gruppe_id INT          NULL COMMENT 'artikel_gruppe, oberste Ebene, als Wert',
  ladebasis_id     INT          NULL COMMENT 'fahrer_ladebasis.id, als Wert',
  fahrzeug         VARCHAR(40)  NULL COMMENT 'Text wie in fahrer_tour.fahrzeug',
  geraet_id        INT          NULL COMMENT 'fahrer_geraet.id (Lager-Tablet), als Wert',
  aktiv            TINYINT(1)   NOT NULL DEFAULT 1,
  sortierung       INT          NOT NULL DEFAULT 0,
  gezaehlt_am      DATETIME     NULL COMMENT 'letzte Inventur; leer = noch nicht gezählt',
  gezaehlt_von     VARCHAR(120) NULL,
  erstellt_am      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_lager_ort_schluessel (schluessel),
  KEY idx_lager_ort_ladebasis (ladebasis_id),
  KEY idx_lager_ort_fahrzeug (fahrzeug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Vorbelegung: je Ladebasis ein Lagerort („Rimsting …“ = Lieferant), dazu Widmann und die beiden Zähler
INSERT IGNORE INTO lager_ort (schluessel, name, art, ladebasis_id, sortierung)
  SELECT CONCAT('ladebasis-', b.id), b.name, IF(b.name LIKE 'Rimsting%', 'lieferant', 'lager'), b.id, b.sortierung
    FROM fahrer_ladebasis b;
INSERT IGNORE INTO lager_ort (schluessel, name, art, sortierung) VALUES
  ('widmann', 'Widmann', 'aussenlager', 100),
  ('beim-kunden', 'Beim Kunden', 'zaehler', 900),
  ('beim-fuellen', 'Beim Füllen', 'zaehler', 910);

-- Buchungsjournal. Zeilen werden nie geändert oder gelöscht; aufheben nur durch Gegenbuchung.
-- Bestand = SUM(menge) je artikel_id, lager_ort_id, zustand.
CREATE TABLE IF NOT EXISTS lager_bewegung (
  id            BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  vorgang_id    CHAR(36)     NOT NULL COMMENT 'fasst die Zeilen einer Buchung zusammen',
  gebucht_am    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'Serverzeit',
  wirksam_am    DATETIME     NOT NULL COMMENT 'fachliche Zeit, bei Belegen die Gerätezeit',
  art           ENUM('eingang','abgang','umlagerung','eigenverbrauch','inventur','schwund','ruecknahme','korrektur') NOT NULL,
  artikel_id    INT          NOT NULL COMMENT 'gas_artikel.id, als Wert',
  artikel_nr    VARCHAR(16)  NOT NULL COMMENT 'Abbild zum Lesen',
  lager_ort_id  INT          NOT NULL,
  zustand       ENUM('voll','leer','stueck') NOT NULL,
  menge         DECIMAL(10,2) NOT NULL COMMENT 'mit Vorzeichen',
  kunde_nr      VARCHAR(20)  NULL,
  quelle        ENUM('hand','beleg','tour','inventur') NOT NULL,
  quelle_ref    VARCHAR(60)  NULL COMMENT 'LS-/BV-Nummer, Tour-ID, Lieferschein',
  bereich       VARCHAR(40)  NULL,
  zweck         VARCHAR(200) NULL,
  grund         VARCHAR(200) NULL,
  einstand_cent INT          NULL,
  von_id        INT          NULL,
  von_name      VARCHAR(255) NULL,
  KEY idx_lager_bewegung_bestand (artikel_id, lager_ort_id, zustand),
  KEY idx_lager_bewegung_quelle (quelle, quelle_ref),
  KEY idx_lager_bewegung_wirksam (wirksam_am),
  KEY idx_lager_bewegung_gebucht (gebucht_am),
  KEY idx_lager_bewegung_kunde (kunde_nr),
  KEY idx_lager_bewegung_artikel_nr (artikel_nr),
  KEY idx_lager_bewegung_vorgang (vorgang_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bestand führen je Artikel: 1 ja, 0 nein, leer = Regel nach Typ (F, P, S, Z ja; D, V nein; neue Typen offen)
ALTER TABLE gas_artikel
  ADD COLUMN IF NOT EXISTS bestand_fuehren TINYINT(1) NULL COMMENT 'Warenwirtschaft (#682): 1 ja, 0 nein, leer = nach Typ';
