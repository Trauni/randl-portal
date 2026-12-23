-- #734: Defekte Flaschen als eigener Bestand, Buchungsart „Tausch defekt“.
-- Nur neue Werte am Ende bestehender Auswahllisten. Vorhandene Zeilen bleiben unverändert, es wird nichts gebucht.
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.
-- Braucht: migration_wawi_lager_682.sql, migration_wawi_inventur_682.sql

SET NAMES utf8mb4;

ALTER TABLE lager_bewegung
  MODIFY art     ENUM('eingang','abgang','umlagerung','eigenverbrauch','inventur','schwund','ruecknahme','korrektur','tausch') NOT NULL,
  MODIFY zustand ENUM('voll','leer','stueck','defekt') NOT NULL;

ALTER TABLE lager_inventur_zeile
  MODIFY zustand ENUM('voll','leer','stueck','defekt') NOT NULL;
