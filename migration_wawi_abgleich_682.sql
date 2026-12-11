-- Warenwirtschaft (#682, PR 2): Merkzettel des Abgleichlaufs je Quelle (Beleg, ab PR 3 auch Tour).
-- Nur additiv: eine neue Tabelle. Ändert und löscht nichts, kein Fremdschlüssel auf fahrer_*.
-- Der Bestand hängt nicht an dieser Tabelle: Gebucht wird immer die Differenz Soll gegen Journal. Sie merkt sich nur,
-- welcher Stand eines Belegs zuletzt geprüft wurde (fingerabdruck), damit der Lauf nicht jede Minute alles rechnet.
-- Mehrfach ausführbar.

CREATE TABLE IF NOT EXISTS lager_abgleich (
  quelle        ENUM('beleg','tour') NOT NULL,
  quelle_ref    VARCHAR(60)  NOT NULL COMMENT 'LS-/BV-Nummer oder Tour-ID, als Wert',
  fingerabdruck VARCHAR(255) NOT NULL COMMENT 'Storno, Korrektur, Fahrzeug zum Zeitpunkt der Prüfung',
  stand         ENUM('gebucht','teilweise','uebersprungen','fehler') NOT NULL,
  grund         VARCHAR(500) NULL COMMENT 'warum übersprungen oder nur teilweise gebucht',
  zeilen        INT          NOT NULL DEFAULT 0 COMMENT 'beim letzten Mal gebuchte Journalzeilen',
  geprueft_am   DATETIME     NOT NULL,
  PRIMARY KEY (quelle, quelle_ref),
  KEY idx_lager_abgleich_stand (stand, geprueft_am)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
