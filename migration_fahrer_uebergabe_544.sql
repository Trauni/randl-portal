-- #544: Übergabe einer laufenden Tour auf ein anderes Gerät (Notfall-Handy übernimmt, oder das Büro weist zu).
-- fahrer_tour.geraet_id bleibt das Gerät, auf dem die Tour jetzt läuft. Neu dazu: von welchem Gerät sie zuletzt kam und wann.
-- Die einzelnen Übergaben stehen im Protokoll der Tour (fahrer_tour_protokoll, Aktion „uebergabe“).
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.
-- Braucht: migration_fahrer_touren_542.sql, migration_fahrer_tour_protokoll_625.sql

SET NAMES utf8mb4;

ALTER TABLE fahrer_tour
  ADD COLUMN IF NOT EXISTS uebergeben_von INT NULL COMMENT 'fahrer_geraet.id, von dem die Tour zuletzt übernommen wurde' AFTER geraet_id,
  ADD COLUMN IF NOT EXISTS uebergeben_am DATETIME NULL AFTER uebergeben_von;
