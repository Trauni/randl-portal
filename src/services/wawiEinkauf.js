/**
 * Warenwirtschaft (#682): Lieferanten aus Lexware (nur lesen), Bestellvorschlag je Lieferant, Lagerort löschen.
 * Regeln in utils/wawiEinkaufRegeln.js. Schreibt nur in die Portal-Datenbank (lieferant, lager_ort, lager_schwelle*).
 */
const { getPool } = require('../db');
const E = require('../utils/wawiEinkaufRegeln');
const { WawiFehler } = require('../utils/wawiRegeln');
const warnung = require('./wawiWarnung');
const lager = require('./wawiLager');

async function lieferanten() {
  const [rows] = await getPool().query(
    `SELECT l.id, l.lexware_id, l.nummer, l.name, l.aktiv, l.abgeglichen_am, COUNT(a.id) AS artikel
       FROM lieferant l LEFT JOIN gas_artikel a ON a.lieferant_id = l.id
      GROUP BY l.id ORDER BY l.aktiv DESC, l.name`);
  return rows.map((r) => ({ ...r, aktiv: !!r.aktiv, artikel: Number(r.artikel) }));
}

/** Lieferanten aus Lexware holen. Wer dort fehlt oder archiviert ist, wird inaktiv (Zuordnungen bleiben). */
async function abgleichen(lexware = require('./lexware')) {
  const kontakte = await lexware.listVendors();
  const liste = kontakte.map(E.lieferantAusKontakt).filter((l) => l.lexware_id);
  const pool = getPool();
  const [alt] = await pool.query('SELECT lexware_id FROM lieferant');
  const vorher = new Set(alt.map((r) => r.lexware_id));
  for (const l of liste) {
    await pool.query(
      `INSERT INTO lieferant (lexware_id, nummer, name, aktiv, abgeglichen_am) VALUES (?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE nummer = VALUES(nummer), name = VALUES(name), aktiv = VALUES(aktiv), abgeglichen_am = NOW()`,
      [l.lexware_id, l.nummer, l.name, l.aktiv]);
  }
  const da = new Set(liste.map((l) => l.lexware_id));
  const weg = [...vorher].filter((x) => !da.has(x));
  if (weg.length) await pool.query('UPDATE lieferant SET aktiv = 0 WHERE lexware_id IN (?)', [weg]);
  const neu = liste.filter((l) => !vorher.has(l.lexware_id)).length;
  console.log(`[WaWi] Lieferanten aus Lexware: ${liste.length} gelesen, ${neu} neu, ${weg.length} nicht mehr da`);
  return { gelesen: liste.length, neu, nichtMehrDa: weg.length };
}

async function vorschlag(lieferantId) {
  const [[l]] = await getPool().query('SELECT id, name, nummer, aktiv FROM lieferant WHERE id = ?', [Number(lieferantId)]);
  if (!l) throw new WawiFehler('Lieferant nicht gefunden');
  const s = await warnung.stand();
  const v = E.bestellVorschlag({ lieferantId: l.id, artikel: s.artikel, orte: s.orte, bestand: s.bestand, reserviert: s.reserviert, schwellen: s.schwellen });
  return { lieferant: { ...l, aktiv: !!l.aktiv }, ...v };
}

async function zahlenFuerOrt(conn, id) {
  const z = async (sql) => Number((await conn.query(sql, [id]))[0][0].n);
  const s = await lager.schalter(conn);
  return {
    buchungen: await z('SELECT COUNT(*) AS n FROM lager_bewegung WHERE lager_ort_id = ?'),
    inventuren: await z('SELECT COUNT(*) AS n FROM lager_inventur WHERE lager_ort_id = ?'),
    reservierungen: await z('SELECT COUNT(*) AS n FROM lager_reservierung WHERE lager_ort_id = ?'),
    belege: await z('SELECT COUNT(*) AS n FROM fahrer_beleg WHERE lager_ort_id = ?'), // vom PC (#724), auch noch nicht gebuchte
    schwellen: await z('SELECT COUNT(*) AS n FROM lager_schwelle WHERE lager_ort_id = ?') + await z('SELECT COUNT(*) AS n FROM lager_schwelle_gruppe WHERE lager_ort_id = ?'),
    standardLager: String(s.werte.standard_lager_id || '') === String(id),
  };
}

/**
 * Lagerort löschen. nach: ID eines Lagers für die Mindestbestände, 'verwerfen' oder leer.
 * Umziehende Schwellen überschreiben am Ziel keinen vorhandenen Wert.
 */
async function loescheOrt(id, nach) {
  const pool = getPool();
  const ort = await lager.ortNachId(id);
  const zahlen = ort ? await zahlenFuerOrt(pool, ort.id) : null;
  const ziel = nach === 'verwerfen' ? 'verwerfen' : nach ? await lager.ortNachId(Number(nach)) : null;
  if (nach && nach !== 'verwerfen' && !ziel) throw new WawiFehler('Ziel-Lager nicht gefunden');
  const hindernis = E.loeschHindernis(ort, zahlen || {}, ziel);
  if (hindernis) throw new WawiFehler(hindernis);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (ziel && ziel !== 'verwerfen') {
      for (const [tabelle, spalte] of [['lager_schwelle', 'artikel_id'], ['lager_schwelle_gruppe', 'gruppe_id']]) {
        // erst lesen, dann einzeln schreiben (INSERT … SELECT aus derselben Tabelle ist in MariaDB mehrdeutig)
        const [zeilen] = await conn.query(`SELECT ${spalte} AS ref, mindest, melde, geaendert_von FROM ${tabelle} WHERE lager_ort_id = ?`, [ort.id]);
        for (const z of zeilen) {
          await conn.query(
            `INSERT INTO ${tabelle} (${spalte}, lager_ort_id, mindest, melde, geaendert_von) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE mindest = COALESCE(mindest, VALUES(mindest)), melde = COALESCE(melde, VALUES(melde))`,
            [z.ref, ziel.id, z.mindest, z.melde, z.geaendert_von]);
        }
      }
    }
    await conn.query('DELETE FROM lager_schwelle WHERE lager_ort_id = ?', [ort.id]);
    await conn.query('DELETE FROM lager_schwelle_gruppe WHERE lager_ort_id = ?', [ort.id]);
    await conn.query('DELETE FROM lager_warnung WHERE lager_ort_id = ?', [ort.id]);
    await conn.query('DELETE FROM lager_ort WHERE id = ?', [ort.id]);
    await conn.commit();
    console.log(`[WaWi] Lagerort ${ort.name} (${ort.id}) gelöscht; Schwellen ${ziel === 'verwerfen' ? 'verworfen' : ziel ? `nach ${ziel.name}` : 'keine'}`);
    warnung.pruefeBald();
    return { geloescht: ort.name, schwellenNach: ziel && ziel !== 'verwerfen' ? ziel.name : null, umgezogen: ziel && ziel !== 'verwerfen' ? zahlen.schwellen : 0 };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { lieferanten, abgleichen, vorschlag, loescheOrt };
