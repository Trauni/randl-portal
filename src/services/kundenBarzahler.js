/**
 * #660: Barzahler je Kunde (customer_barzahler). Lesen für Kundenliste und -detail, Schalter im Kundenmodul.
 * Schlüssel: Shop-Kunden-ID (kunde_id), Altbestand über die SER-Nummer (ser_nr). Der Shop wird nicht beschrieben.
 */
const { getPool } = require('../db');
const { barzahlerSchluessel, barzahlerKarte, istBarzahler } = require('./fahrerKundenstamm');

/** Shop-Kunden-IDs sind UUIDs. */
const SHOP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Set der Schlüssel aller Barzahler (siehe barzahlerSchluessel). */
async function schluessel(db = getPool()) {
  const [rows] = await db.execute('SELECT ser_nr, kunde_id FROM customer_barzahler');
  return new Set(rows.flatMap(barzahlerSchluessel));
}

/** Kunden (aus dem Shop) mit Feld barzahler: true/false. */
async function markiere(kunden, db = getPool()) {
  const s = await schluessel(db);
  return (kunden || []).map((c) => ({ ...c, barzahler: istBarzahler(c, s) }));
}

/**
 * Schalter setzen. kunde: Shop-Kunde { id, customer_number, name, company_name }.
 * an: Eintrag mit Shop-ID und SER-Nummer (falls vorhanden). aus: alle Einträge zu ID oder SER-Nummer löschen.
 */
async function setze(kunde, an, von, db = getPool()) {
  const id = kunde && kunde.id != null ? String(kunde.id).trim() : '';
  if (!SHOP_ID.test(id)) throw Object.assign(new Error('Kunde ohne gültige ID'), { status: 400 });
  const ser = kunde.customer_number != null && String(kunde.customer_number).trim() ? String(kunde.customer_number).trim() : null;
  const name = String(kunde.company_name || kunde.name || '').slice(0, 200) || null;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Erst alte Einträge zu diesem Kunden weg (ID oder SER-Nummer), dann ggf. einen neuen: so gibt es nie zwei.
    await conn.execute('DELETE FROM customer_barzahler WHERE kunde_id = ? OR (? IS NOT NULL AND ser_nr = ?)', [id, ser, ser]);
    if (an) await conn.execute('INSERT INTO customer_barzahler (ser_nr, kunde_id, name, gesetzt_von) VALUES (?, ?, ?, ?)', [ser, id, name, von || null]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  console.log(`[Kunden] Barzahler ${an ? 'an' : 'aus'}: Kunde ${id}${ser ? ` (SER ${ser})` : ''} von ${von || '?'}`);
  return { barzahler: !!an };
}

/**
 * Vor der Übergabe an Lexware (#735): Ist der Kunde Barzahler? true, false oder null (nicht feststellbar).
 * kunde: Zeile aus dem Shop. Die Kundennummer des Belegs zählt mit, falls dieselbe Nummer an einem zweiten Shop-Kunden hängt.
 */
async function istKundeBarzahler({ kunde, kundeNr }, { holeKundenstamm, db = getPool() }) {
  if (kunde && istBarzahler(kunde, await schluessel(db))) return true;
  const karte = await barzahlerKarte(holeKundenstamm);
  const ausStamm = karte.get(String(kundeNr ?? '').trim());
  // Nicht im Stamm (z. B. im Portal ausgeblendet): Dann zählt der Shop-Kunde selbst. Ohne Stamm bleibt es offen.
  return ausStamm ?? (kunde && karte.size ? false : null);
}

module.exports = { schluessel, markiere, setze, istKundeBarzahler };
