-- Warenwirtschaft (#682, PR 8): Artikelbilder, eigener Einkaufspreis je Artikel, Anfangsstand des Flaschenkontos je Kunde.
-- Nur additiv: drei neue Tabellen. Ändert und löscht nichts, kein Fremdschlüssel auf fahrer_* oder gas_artikel.
-- Mehrfach ausführbar.

-- Bilder je Artikel (HANDOFF 6.6). Dateien liegen in ARTIKEL_BILD_DIR (außerhalb von public_html), nicht in der Datenbank.
-- Die Bilder des Shops (shop-images) bleiben davon getrennt.
CREATE TABLE IF NOT EXISTS artikel_bild (
  id             INT           NOT NULL AUTO_INCREMENT PRIMARY KEY,
  artikel_id     INT           NOT NULL COMMENT 'gas_artikel.id, als Wert',
  artikel_nr     VARCHAR(16)   NOT NULL COMMENT 'Abbild, zugleich Ordnername',
  dateiname      VARCHAR(255)  NOT NULL COMMENT 'Originalname zum Anzeigen',
  pfad           VARCHAR(300)  NOT NULL COMMENT 'relativ zu ARTIKEL_BILD_DIR',
  vorschau_pfad  VARCHAR(300)  NULL     COMMENT 'Vorschau 640 px, relativ',
  mime_typ       VARCHAR(60)   NOT NULL,
  groesse_bytes  INT           NOT NULL,
  reihenfolge    INT           NOT NULL DEFAULT 0,
  vorschaubild   TINYINT(1)    NOT NULL DEFAULT 0 COMMENT 'Bild für Liste und Kopf, höchstens eins je Artikel',
  hochgeladen_von VARCHAR(255) NULL,
  hochgeladen_am DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  geloescht_am   DATETIME      NULL     COMMENT 'weich gelöscht, Datei liegt dann unter _geloescht',
  geloescht_von  VARCHAR(255)  NULL,
  KEY idx_artikel_bild_artikel (artikel_id, geloescht_am, reihenfolge)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Eigener Einkaufspreis je Artikel (HANDOFF 6.6) für alles ohne Preisgruppe in gas_ek_preis, und vorrangig vor ihr.
-- Jede Zeile ist ein Stand mit „gültig ab“; geändert wird durch eine neue Zeile, nichts wird überschrieben.
CREATE TABLE IF NOT EXISTS artikel_ek_preis (
  id            INT           NOT NULL AUTO_INCREMENT PRIMARY KEY,
  artikel_id    INT           NOT NULL COMMENT 'gas_artikel.id, als Wert',
  artikel_nr    VARCHAR(16)   NOT NULL,
  lieferant     VARCHAR(120)  NULL,
  preis_cent    INT           NOT NULL COMMENT 'netto je Basis',
  basis         ENUM('stueck','kg','l','m') NOT NULL DEFAULT 'stueck',
  gueltig_ab    DATE          NOT NULL,
  notiz         VARCHAR(200)  NULL,
  erfasst_von   VARCHAR(255)  NULL,
  erfasst_am    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_artikel_ek_preis_artikel (artikel_id, gueltig_ab)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Anfangsstand des Flaschenkontos (#517): Flaschen eines Pfandartikels beim Kunden zu einem Stichtag, von Hand gesetzt.
-- Danach zählen die Buchungen am Zähler „Beim Kunden“ ab diesem Tag dazu. Jede Änderung ist eine neue Zeile; es gilt die jüngste.
CREATE TABLE IF NOT EXISTS lager_flaschenkonto_start (
  id            INT           NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunde_nr      VARCHAR(20)   NOT NULL COMMENT 'Lexware-Kundennummer wie in lager_bewegung.kunde_nr',
  artikel_id    INT           NOT NULL COMMENT 'gas_artikel.id des Pfandartikels, als Wert',
  artikel_nr    VARCHAR(16)   NOT NULL,
  menge         DECIMAL(10,2) NOT NULL,
  stand_am      DATE          NOT NULL,
  notiz         VARCHAR(200)  NULL,
  von_name      VARCHAR(255)  NULL,
  erfasst_am    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_flaschenkonto_start (kunde_nr, artikel_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
