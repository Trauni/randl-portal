-- #572 Ladungsgewicht: Leergewicht (Tara) der Flasche je Artikel, im Artikelstamm gepflegt, an die Fahrer-App als leergewichtKg.
-- Der SER-Import kennt das Feld nicht und überschreibt es darum nie. Werte von Widmann: dr-ser-abloese docs/artikelstamm/leergewichte-572.sql.
ALTER TABLE gas_artikel
  ADD COLUMN leergewicht_kg DECIMAL(6,2) NULL COMMENT 'Leergewicht (Tara) der Flasche in kg (#572)' AFTER fuellgewicht_kg;
