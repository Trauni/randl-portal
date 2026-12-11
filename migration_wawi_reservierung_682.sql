-- Warenwirtschaft (#682, PR 4): Reservierungen (Shop, Tour, von Hand).
-- Nur additiv: eine neue Tabelle. Der Schalter reservieren_auto liegt schon in wawi_einstellung (PR 1).
-- Ändert und löscht nichts, kein Fremdschlüssel auf fahrer_* oder gas_artikel. Reserviert mindert nie den Bestand.
-- Mehrfach ausführbar.

CREATE TABLE IF NOT EXISTS lager_reservierung (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  artikel_id    INT           NOT NULL COMMENT 'gas_artikel.id, als Wert',
  artikel_nr    VARCHAR(40)   NOT NULL COMMENT 'Abbild zum Zeitpunkt der Reservierung',
  lager_ort_id  INT           NOT NULL,
  menge         DECIMAL(10,2) NOT NULL,
  faellig_am    DATE          NOT NULL,
  quelle        ENUM('shop','rhythmus','tour','hand') NOT NULL,
  quelle_ref    VARCHAR(60)   NOT NULL COMMENT 'Shop: Bestell-ID; Tour: Stopp-ID; Hand: eigene Kennung',
  bestell_id    VARCHAR(40)   NULL     COMMENT 'Shop-Bestellung, auch bei Tour-Stopps aus einer Bestellung',
  tour_id       INT           NULL,
  kunde_nr      VARCHAR(20)   NULL,
  kunde_name    VARCHAR(160)  NULL,
  notiz         VARCHAR(255)  NULL,
  status        ENUM('offen','erfuellt','verfallen','aufgehoben') NOT NULL DEFAULT 'offen',
  status_grund  VARCHAR(120)  NULL,
  erstellt_am   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  geaendert_am  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  von_name      VARCHAR(120)  NULL,
  CONSTRAINT fk_lager_reservierung_ort FOREIGN KEY (lager_ort_id) REFERENCES lager_ort(id),
  UNIQUE KEY uq_lager_reservierung_quelle (quelle, quelle_ref, artikel_id),
  KEY idx_lager_reservierung_offen (status, lager_ort_id, artikel_id),
  KEY idx_lager_reservierung_faellig (faellig_am)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
