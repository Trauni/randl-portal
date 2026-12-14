-- #660: Schalter „Barzahler“ im Kundenmodul. Bisher nur über die alte SER-Nummer (ser_nr) – ein Kunde ohne SER-Nummer
-- (nur in Lexware angelegt) ließ sich nicht markieren. Neu: Schlüssel ist die Shop-Kunden-ID (customers.id), wie bei
-- customer_exclusions. Bestehende Einträge mit ser_nr gelten weiter; der Schalter schreibt beides.

SET NAMES utf8mb4;

ALTER TABLE customer_barzahler
  DROP PRIMARY KEY,
  ADD COLUMN id INT NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST,
  MODIFY ser_nr VARCHAR(20) NULL COMMENT 'SER-Kundennummer = customers.customer_number im Shop (Altbestand, optional)',
  ADD COLUMN kunde_id INT NULL COMMENT 'Shop-Kunden-ID (customers.id)' AFTER ser_nr,
  ADD COLUMN gesetzt_von VARCHAR(100) NULL AFTER angelegt_am,
  ADD UNIQUE KEY uq_barzahler_ser (ser_nr),
  ADD UNIQUE KEY uq_barzahler_kunde (kunde_id);
