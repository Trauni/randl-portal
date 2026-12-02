-- #646: Beleg ohne Bestellung aus der Fahrer-App (#615, Konzept #513 Abschnitt 10, Schritt 17, Repo dr-ser-abloese).
-- Der Fahrer legt unterwegs einen Beleg für einen Kunden aus der Kundensuche an. Es gibt dazu keinen Stopp, also muss
-- der Beleg den Kunden selbst tragen: Nummer (Spalte gibt es schon), Name und Adresse, wie sie auf dem Gerät standen.
-- Vorher Backup:  mariadb-dump radmin_randl_portal > portal_vor_646.sql
-- Ausführen:      mariadb radmin_randl_portal < migration_fahrer_manueller_beleg_646.sql (mehrfach ausführbar)

SET NAMES utf8mb4;

ALTER TABLE fahrer_beleg
  ADD COLUMN IF NOT EXISTS manuell       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = ohne Bestellung vom Fahrer angelegt (#646)' AFTER kunde_nr,
  ADD COLUMN IF NOT EXISTS kunde_name    VARCHAR(160) NULL COMMENT 'nur ohne Bestellung: Name laut Gerät, sonst steht er am Stopp' AFTER manuell,
  ADD COLUMN IF NOT EXISTS kunde_adresse VARCHAR(255) NULL COMMENT 'nur ohne Bestellung: Adresse laut Gerät' AFTER kunde_name;

-- Schon eingegangene Belege ohne Bestellung (seit App 0.10.0, 26.11.2026) nachtragen: Kunde und Kennzeichen stehen im
-- Original-Ereignis. Nur Tour-Geräte, nur Belege ohne Stopp, nur wo noch nichts eingetragen ist.
UPDATE fahrer_beleg b
  JOIN fahrer_ereignis ev ON ev.id = b.ereignis_id
  JOIN fahrer_geraet g ON g.id = b.geraet_id
   SET b.manuell       = 1,
       b.kunde_nr      = COALESCE(b.kunde_nr, LEFT(NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.kunde_nr'))), ''), 'null'), 20)),
       b.kunde_name    = LEFT(NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.kunde_name'))), ''), 'null'), 160),
       b.kunde_adresse = LEFT(NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.kunde_adresse'))), ''), 'null'), 255)
 WHERE b.manuell = 0 AND b.stopp_id IS NULL AND g.rolle <> 'lager'
   AND JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.manuell')) = 'true';
