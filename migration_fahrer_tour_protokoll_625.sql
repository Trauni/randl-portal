-- #625: Vorgangsprotokoll der Tour (Büro-Aktionen: wer, wann, Begründung). Storno braucht eine Begründung.
-- Kein Fremdschlüssel auf fahrer_tour: Auch das Löschen einer (belegfreien) Tour bleibt im Protokoll stehen.
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS fahrer_tour_protokoll (
  id       BIGINT AUTO_INCREMENT PRIMARY KEY,
  tour_id  INT          NOT NULL,
  aktion   VARCHAR(30)  NOT NULL COMMENT 'freigeben, zurueck, stornieren, beenden, buero_check, buero_check_zurueck, geloescht',
  von      VARCHAR(120) NULL     COMMENT 'Portal-Login',
  am       DATETIME     NOT NULL,
  grund    VARCHAR(500) NULL     COMMENT 'Pflicht beim Storno',
  KEY idx_fahrer_tour_protokoll_tour (tour_id, am)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
