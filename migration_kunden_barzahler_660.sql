-- #660: Barzahler je Kunde (SER-Bezahltyp Q = Quittung). Alle Kunden, die hier nicht stehen, sind Rechnungskunden
-- (Bezahltyp L = Lieferschein). Schlüssel ist die alte SER-Kundennummer (Shop: customers.customer_number), weil der
-- Abgleich aus dem alten SER-Export kommt. Der Kundenstamm für die Fahrer-Geräte setzt daraus das Feld „barzahler“.
-- Erstbefüllung: die Q-Kunden aus dem SER-Export (Stand 10.12.2026), ohne „Frei …“ und Lagerverkauf.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS customer_barzahler (
  ser_nr      VARCHAR(20)  NOT NULL PRIMARY KEY COMMENT 'SER-Kundennummer = customers.customer_number im Shop',
  name        VARCHAR(200) NULL COMMENT 'nur zum Lesen, maßgeblich ist die Nummer',
  angelegt_am DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO customer_barzahler (ser_nr, name) VALUES
  ('1252223',  'Kaiser Franz'),
  ('2',        'Frau Kurtz'),
  ('6',        'Taverna Giamas'),
  ('7',        'Almira Beganovic'''),
  ('125011',   'Kebap-Haus Rott'),
  ('125012',   'World of Kebap'),
  ('125014',   'Ghanam Mahmod Center Imbiss'),
  ('125017',   'Sascha Kaufmann'),
  ('12522731', 'L''Arena'),
  ('125024',   'Fit Food'),
  ('10093',    'Perla Di Calabria'),
  ('1252267',  'Thomas Schalch'),
  ('125050',   'Arnold Paul'),
  ('125093',   'Göpfert Haushaltswarenfachgeschäft'),
  ('125197',   'Christian Moser'),
  ('125253',   'Gökduman Petra'),
  ('125289',   'Stöhr');
