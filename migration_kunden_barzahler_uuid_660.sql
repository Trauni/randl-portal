-- #660: Shop-Kunden-IDs sind UUIDs, keine Zahlen. kunde_id war INT, darum ging der Schalter nicht.
ALTER TABLE customer_barzahler
  MODIFY kunde_id VARCHAR(36) NULL COMMENT 'Shop-Kunden-ID (customers.id, UUID)';
