-- Disposition: Bestellung von Hand als schon ausgeliefert oder als noch offen vermerken. Geht vor Stichtag und Shop-Status.
-- Nur im Portal, Shop und SER bleiben unverändert. Mehrfach ausführbar.
CREATE TABLE IF NOT EXISTS fahrer_bestell_vermerk (
  bestell_id   CHAR(36)                       NOT NULL PRIMARY KEY COMMENT 'webshop_orders.id (andere Datenbank, kein Fremdschlüssel)',
  vermerk      ENUM('ausgeliefert', 'offen')  NOT NULL,
  von          VARCHAR(120)                   NULL,
  am           DATETIME                       NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
