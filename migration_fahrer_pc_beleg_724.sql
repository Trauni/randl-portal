-- #724: Lieferschein und Barverkauf am PC erfassen (ohne Tablet).
-- Das Büro bekommt ein eigenes „Gerät“ mit eigenem Nummernkreis (LS-BUERO-0001, BV-BUERO-0001). Es wird nie gekoppelt.
-- Am Beleg neu: der gewählte Lagerort (dort bucht der Abgleich ab) und die Bestellung (Belege vom PC haben keinen Stopp).
-- Nur zusätzliche Spalten und eine neue Rolle, bestehende Belege bleiben unverändert.
-- Vorher Backup macht scripts/deploy.sh. Mehrfach ausführbar.
-- Braucht: migration_fahrer_lager_516.sql

SET NAMES utf8mb4;

ALTER TABLE fahrer_geraet
  MODIFY rolle ENUM('tablet','notfall','lager','buero') NOT NULL COMMENT 'lager = festes Tablet am Lager (#516), buero = Belege am PC (#724), nie gekoppelt';

INSERT INTO fahrer_geraet (geraet_uid, kennung, rolle, bezeichnung)
  SELECT UUID(), 'BUERO', 'buero', 'Büro (Belege am PC)' FROM DUAL
   WHERE NOT EXISTS (SELECT 1 FROM fahrer_geraet WHERE rolle = 'buero' OR kennung = 'BUERO');

ALTER TABLE fahrer_beleg
  ADD COLUMN IF NOT EXISTS lager_ort_id INT      NULL COMMENT 'nur Belege vom PC (#724): gewählter Lagerort (lager_ort.id, als Wert)',
  ADD COLUMN IF NOT EXISTS bestell_id   CHAR(36) NULL COMMENT 'nur Belege vom PC (#724): webshop_orders.id; bei Touren steht sie am Stopp',
  ADD KEY IF NOT EXISTS idx_fahrer_beleg_bestellung (bestell_id);
