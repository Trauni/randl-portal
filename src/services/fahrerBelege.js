/**
 * Belege und Vorgänge der Fahrer-App für das Büro (#516, #519): Lesen aus fahrer_beleg, fahrer_beleg_position und
 * fahrer_ereignis. Tour-Belege (Lieferscheine und Quittungen für Barzahler, #558), Lieferscheine und Barverkäufe vom
 * Lager-Tablet, Stornos.
 * Abgestellt (#574): art und abstellort stehen nur im Original-Ereignis (beleg.erstellt), nicht in fahrer_beleg.
 * Der Kunde steht am Stopp. Ein Beleg ohne Bestellung (#646, manuell = 1) hat keinen Stopp und trägt Name und Adresse selbst.
 * Zeiträume kommen als Date-Grenzen [von, bis) aus dem Aufrufer (deutsche Tagesgrenzen, siehe berlinTag).
 */
const { getPool } = require('../db');

/** Beginn eines Kalendertags in Seeon (YYYY-MM-DD) als Date, unabhängig von der Zeitzone des Servers. */
function berlinTagesbeginn(tag) {
  const [y, m, d] = String(tag).split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  // Versatz Berlin zu UTC an diesem Tag (Winter +1, Sommer +2). Um 12 Uhr UTC gemessen, also nie mitten im Wechsel.
  const teil = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', timeZoneName: 'shortOffset' })
    .formatToParts(new Date(utc + 12 * 3600e3)).find((p) => p.type === 'timeZoneName').value; // „GMT+1“
  const m2 = /GMT([+-]\d+)(?::(\d+))?/.exec(teil);
  const versatzMin = m2 ? Number(m2[1]) * 60 + Math.sign(Number(m2[1])) * Number(m2[2] || 0) : 0;
  return new Date(utc - versatzMin * 60000);
}
/** Kalendertag in Seeon (YYYY-MM-DD) zu einem Zeitpunkt. */
const berlinTag = (zeit) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(zeit));
/** Folgetag als YYYY-MM-DD. */
function naechsterTag(tag) {
  const [y, m, d] = String(tag).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

// #669: Hat das Büro korrigiert, gelten die korrigierten Mengen (Bestand, Summen, Lexware). Der unterschriebene Stand bleibt.
const G = 'COALESCE(p.geliefert_korr, p.geliefert)';
const L = 'COALESCE(p.leergut_korr, p.leergut)';

const BELEG_FELDER = `b.ls_nummer, b.belegart, b.geraet_id, g.kennung AS geraet_kennung, g.rolle AS geraet_rolle, b.employee_id,
  e.full_name AS fahrer_name, b.tour_id, t.bezeichnung AS tour_name, b.stopp_id, s.auftrag_ref, COALESCE(s.bestell_id, b.bestell_id) AS bestell_id, b.kunde_nr, b.manuell,
  b.lager_ort_id, lo.name AS lager_ort_name,
  COALESCE(s.kunde_name, b.kunde_name) AS kunde_name, COALESCE(s.kunde_adresse, b.kunde_adresse) AS kunde_adresse,
  b.erstellt_am, b.eingegangen_am, b.unterzeichner, b.verkaeufer, b.zahlart, b.summe_netto_cent, b.summe_brutto_cent,
  b.markierung, b.storniert_am, b.storno_grund, b.storno_verkaeufer,
  b.lexware_id, b.lexware_am, b.lexware_von, b.lexware_barzahler, b.lexware_fehler, b.lexware_fehler_am, b.bestellung_fertig_am, b.bestellung_fehler,
  t.status AS tour_status, t.buero_check_am, b.korrigiert_am, b.korrigiert_von, b.korrektur_grund, b.storno_von,
  NULLIF(JSON_UNQUOTE(JSON_EXTRACT(ev0.payload, '$.art')), 'null') AS art,
  NULLIF(JSON_UNQUOTE(JSON_EXTRACT(ev0.payload, '$.abstellort')), 'null') AS abstellort`;
const BELEG_JOIN = `fahrer_beleg b
  LEFT JOIN fahrer_geraet g ON g.id = b.geraet_id
  LEFT JOIN employees e ON e.id = b.employee_id
  LEFT JOIN fahrer_tour t ON t.id = b.tour_id
  LEFT JOIN fahrer_stopp s ON s.id = b.stopp_id
  LEFT JOIN lager_ort lo ON lo.id = b.lager_ort_id
  LEFT JOIN fahrer_ereignis ev0 ON ev0.id = b.ereignis_id`;

/**
 * Belege eines Zeitraums, neueste zuerst. filter: { von, bis (Date), geraetId?, belegart?, nurLager?, storniert? ('ja'|'nein'), suche? }
 * Mit Zahl der Positionen und den gelieferten Flaschen (ohne Zubehör kann das Portal hier nicht trennen: Summe aller Mengen).
 */
async function liste({ von, bis, geraetId, belegart, nurLager, storniert, suche, limit = 500 }) {
  const wo = ['b.erstellt_am >= ?', 'b.erstellt_am < ?'];
  const werte = [von, bis];
  if (geraetId) { wo.push('b.geraet_id = ?'); werte.push(Number(geraetId)); }
  if (belegart === 'LS' || belegart === 'BV') { wo.push('b.belegart = ?'); werte.push(belegart); }
  if (nurLager) wo.push("g.rolle = 'lager'");
  if (storniert === 'ja') wo.push('b.storniert_am IS NOT NULL');
  if (storniert === 'nein') wo.push('b.storniert_am IS NULL');
  if (suche) {
    wo.push('(b.ls_nummer LIKE ? OR b.kunde_nr LIKE ? OR s.kunde_name LIKE ? OR b.kunde_name LIKE ? OR b.unterzeichner LIKE ? OR b.verkaeufer LIKE ?)');
    const q = `%${String(suche).trim()}%`;
    werte.push(q, q, q, q, q, q);
  }
  const [rows] = await getPool().query(
    `SELECT ${BELEG_FELDER},
       (SELECT COUNT(*) FROM fahrer_beleg_position p WHERE p.ls_nummer = b.ls_nummer) AS positionen,
       (SELECT COALESCE(SUM(${G}), 0) FROM fahrer_beleg_position p WHERE p.ls_nummer = b.ls_nummer) AS menge,
       (SELECT COALESCE(SUM(${L}), 0) FROM fahrer_beleg_position p WHERE p.ls_nummer = b.ls_nummer) AS leergut
     FROM ${BELEG_JOIN} WHERE ${wo.join(' AND ')} ORDER BY b.erstellt_am DESC, b.ls_nummer DESC LIMIT ${Math.min(Number(limit) || 500, 2000)}`,
    werte);
  return rows;
}

/** Ein Beleg mit Positionen, Unterschrift und allen Ereignissen, die ihn betreffen (auch abgelehnte). */
async function detail(nummer) {
  const pool = getPool();
  const [rows] = await pool.execute(`SELECT ${BELEG_FELDER}, b.unterschrift_png FROM ${BELEG_JOIN} WHERE b.ls_nummer = ?`, [nummer]);
  if (!rows[0]) return null;
  const [positionen] = await pool.execute(
    'SELECT id, artikel_nr, bezeichnung, soll, geliefert, leergut, geliefert_korr, leergut_korr, preis_netto_cent, mwst_satz FROM fahrer_beleg_position WHERE ls_nummer = ? ORDER BY id', [nummer]);
  const [korrekturen] = await pool.execute(
    'SELECT id, art, am, von, grund, aenderungen FROM fahrer_beleg_korrektur WHERE ls_nummer = ? ORDER BY am, id', [nummer]);
  const [ereignisse] = await pool.execute(
    `SELECT ev.id, ev.uuid, ev.typ, ev.lfd, ev.geraet_zeit, ev.eingegangen_am, ev.status, ev.fehler_code, ev.fehler_text, ev.markierung, g.kennung AS geraet_kennung
       FROM fahrer_ereignis ev LEFT JOIN fahrer_geraet g ON g.id = ev.geraet_id
      WHERE ev.typ IN ('beleg.erstellt', 'beleg.storniert') AND JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.ls_nummer')) = ?
      ORDER BY ev.id`, [nummer]);
  return { ...rows[0], positionen, ereignisse, korrekturen };
}

/** Positionen mehrerer Belege auf einmal (Sammelmail, PDF). */
async function positionenZu(nummern) {
  if (!nummern.length) return [];
  const [rows] = await getPool().query(
    'SELECT ls_nummer, artikel_nr, bezeichnung, soll, geliefert, leergut, geliefert_korr, leergut_korr, preis_netto_cent, mwst_satz FROM fahrer_beleg_position WHERE ls_nummer IN (?) ORDER BY ls_nummer, id', [nummern]);
  return rows;
}

/**
 * Alle Ereignisse aus der Outbox der Geräte, neueste zuerst: das Protokoll der Vorgänge.
 * filter: { von, bis (Date), geraetId?, typ?, status? ('ok'|'fehler') }
 */
async function vorgaenge({ von, bis, geraetId, typ, status, limit = 1000 }) {
  const wo = ['ev.eingegangen_am >= ?', 'ev.eingegangen_am < ?'];
  const werte = [von, bis];
  if (geraetId) { wo.push('ev.geraet_id = ?'); werte.push(Number(geraetId)); }
  if (typ) { wo.push('ev.typ = ?'); werte.push(String(typ)); }
  if (status === 'ok' || status === 'fehler') { wo.push('ev.status = ?'); werte.push(status); }
  const [rows] = await getPool().query(
    `SELECT ev.id, ev.typ, ev.lfd, ev.geraet_zeit, ev.eingegangen_am, ev.status, ev.fehler_code, ev.fehler_text, ev.markierung,
            ev.tour_id, ev.stopp_id, g.kennung AS geraet_kennung, e.full_name AS fahrer_name,
            JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.ls_nummer')) AS ls_nummer,
            JSON_UNQUOTE(JSON_EXTRACT(ev.payload, '$.verkaeufer')) AS verkaeufer
       FROM fahrer_ereignis ev LEFT JOIN fahrer_geraet g ON g.id = ev.geraet_id LEFT JOIN employees e ON e.id = ev.employee_id
      WHERE ${wo.join(' AND ')} ORDER BY ev.id DESC LIMIT ${Math.min(Number(limit) || 1000, 5000)}`,
    werte);
  return rows;
}

/**
 * Belege für die Sammelmail eines Tages: alle Belege der Lager-Tablets und die Quittungen von den Touren (#558, BV vom
 * Fahrer-Gerät). Am Tag erstellt, dazu Barverkäufe aus früheren Tagen, die erst nach dem letzten Versand storniert
 * wurden (ein Storno nach 18 Uhr wäre sonst in keiner Mail). Lieferscheine von den Touren gehören nicht dazu.
 */
async function lagerTag({ von, bis, stornoSeit }) {
  const [rows] = await getPool().query(
    `SELECT ${BELEG_FELDER}, b.unterschrift_png FROM ${BELEG_JOIN}
      WHERE (g.rolle = 'lager' OR b.belegart = 'BV') AND ((b.erstellt_am >= ? AND b.erstellt_am < ?)
         OR (b.erstellt_am < ? AND b.storniert_am IS NOT NULL AND b.storniert_am >= ?))
      ORDER BY b.erstellt_am, b.ls_nummer`,
    [von, bis, von, stornoSeit || bis]);
  return rows;
}

/**
 * Belege zu Kunden oder Bestellungen, ohne Zeitraum, neueste zuerst (Kunden- und Bestellansicht).
 * kundenNr: Kundennummern (Lexware und SER, der Beleg trägt die Nummer, die beim Stopp stand),
 * bestellIds: webshop_orders.id, verknüpft über den Stopp der Tourplanung (fahrer_stopp.bestell_id) oder am Beleg selbst (PC, #724).
 */
async function zuordnung({ kundenNr = [], bestellIds = [], tourIds = [], limit = 200 }) {
  const kn = [...new Set(kundenNr.map((x) => String(x).trim()).filter(Boolean))];
  const bi = [...new Set(bestellIds.map((x) => String(x).trim()).filter(Boolean))];
  const ti = [...new Set(tourIds.map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!kn.length && !bi.length && !ti.length) return [];
  const oder = [];
  const werte = [];
  if (kn.length) { oder.push('b.kunde_nr IN (?)'); werte.push(kn); }
  if (bi.length) { oder.push('(s.bestell_id IN (?) OR b.bestell_id IN (?))'); werte.push(bi, bi); }
  if (ti.length) { oder.push('b.tour_id IN (?)'); werte.push(ti); }
  const [rows] = await getPool().query(
    `SELECT ${BELEG_FELDER},
       (SELECT COALESCE(SUM(${G}), 0) FROM fahrer_beleg_position p WHERE p.ls_nummer = b.ls_nummer) AS menge,
       (SELECT COALESCE(SUM(${L}), 0) FROM fahrer_beleg_position p WHERE p.ls_nummer = b.ls_nummer) AS leergut
     FROM ${BELEG_JOIN} WHERE ${oder.join(' OR ')} ORDER BY b.erstellt_am DESC, b.ls_nummer DESC LIMIT ${Math.min(Number(limit) || 200, 1000)}`,
    werte);
  return rows;
}

/** Geräte für Filter: Kennung und Rolle. */
async function geraete() {
  const [rows] = await getPool().execute('SELECT id, kennung, rolle FROM fahrer_geraet ORDER BY rolle, kennung');
  return rows;
}

// ── Lieferschein in Lexware (#644, #611) ─────────────────────────────────────────────────────────────────────────

/** Beleg mit allem, was der Lieferschein braucht: Tourstatus, Büro-Check, Lexware-Status, Positionen. */
async function belegFuerLexware(nummer) {
  const pool = getPool();
  const [rows] = await pool.execute(`SELECT ${BELEG_FELDER}, b.lexware_sperre FROM ${BELEG_JOIN} WHERE b.ls_nummer = ?`, [nummer]);
  if (!rows[0]) return null;
  // #669: Der Lieferschein nimmt die korrigierten Mengen
  const [positionen] = await pool.execute(
    `SELECT p.id, p.artikel_nr, p.bezeichnung, p.soll, ${G} AS geliefert, ${L} AS leergut FROM fahrer_beleg_position p WHERE p.ls_nummer = ? ORDER BY p.id`, [nummer]);
  return { ...rows[0], positionen };
}

/** Bestellte Mengen des Stopps (Soll aus der Planung). */
async function bestelltePositionen(stoppId) {
  const [rows] = await getPool().execute('SELECT artikel_nr, soll_menge, soll_leergut FROM fahrer_stopp_position WHERE stopp_id = ? ORDER BY id', [stoppId]);
  return rows;
}

/** Bestellte Mengen eines Belegs vom PC (#724), wie beim Erfassen aus der Bestellung übernommen. Leer ohne Bestellung. */
async function bestellteAusBeleg(nummer) {
  const [rows] = await getPool().execute('SELECT ev.payload FROM fahrer_beleg b JOIN fahrer_ereignis ev ON ev.id = b.ereignis_id WHERE b.ls_nummer = ?', [nummer]);
  const e = JSON.parse(rows[0]?.payload || '{}');
  if (!e.bestell_id) return [];
  return (e.positionen || []).filter((p) => p.soll != null).map((p) => ({ artikel_nr: p.artikelNr, soll_menge: p.soll, soll_leergut: p.sollLeergut ?? null }));
}

/** Weitere gültige Belege zur selben Bestellung, wenn einer davon vom PC ist (#724): Lieferung womöglich doppelt erfasst. */
async function belegeNebenPc(bestellId, nummer) {
  const [rows] = await getPool().execute(
    `SELECT b.ls_nummer, g.rolle, b.lexware_id FROM fahrer_beleg b JOIN fahrer_geraet g ON g.id = b.geraet_id LEFT JOIN fahrer_stopp s ON s.id = b.stopp_id
      WHERE (b.bestell_id = ? OR s.bestell_id = ?) AND b.storniert_am IS NULL ORDER BY b.erstellt_am`, [bestellId, bestellId]);
  return rows.some((r) => r.rolle === 'buero') ? rows.filter((r) => r.ls_nummer !== nummer) : [];
}

/** Artikel mit Lexware-ID und Flaschenbezug, dazu die Pfand- und Nutzungsflaschen-Artikel. { [artikel_nr]: Zeile } */
async function artikelZu(nummern) {
  const SPALTEN = 'artikel_nr, bezeichnung, typ, zaehlt_als_flasche, lexware_id, pfand_artikel_nr, kaufflasche_artikel_nr';
  const karte = {};
  let offen = [...new Set(nummern.filter(Boolean))];
  for (let runde = 0; runde < 2 && offen.length; runde++) {
    const [rows] = await getPool().query(`SELECT ${SPALTEN} FROM gas_artikel WHERE artikel_nr IN (?)`, [offen]);
    for (const r of rows) karte[r.artikel_nr] = r;
    offen = [...new Set(rows.flatMap((r) => [r.pfand_artikel_nr, r.kaufflasche_artikel_nr]).filter((n) => n && !karte[n]))];
  }
  return karte;
}

/** Übergabe beginnen: nur, wenn noch kein Lieferschein da ist und keine andere Übergabe läuft (2 Minuten). */
async function sperreSetzen(nummer, jetzt) {
  const [r] = await getPool().execute(
    `UPDATE fahrer_beleg SET lexware_sperre = ?
      WHERE ls_nummer = ? AND lexware_id IS NULL AND (lexware_sperre IS NULL OR lexware_sperre < DATE_SUB(?, INTERVAL 2 MINUTE))`,
    [jetzt, nummer, jetzt]);
  return r.affectedRows > 0;
}
async function sperreLoesen(nummer) {
  await getPool().execute('UPDATE fahrer_beleg SET lexware_sperre = NULL WHERE ls_nummer = ?', [nummer]);
}
async function uebergabeSpeichern(nummer, { id, am, von, barzahler = null }) {
  await getPool().execute(
    'UPDATE fahrer_beleg SET lexware_id = ?, lexware_am = ?, lexware_von = ?, lexware_barzahler = ?, lexware_fehler = NULL, lexware_fehler_am = NULL, lexware_sperre = NULL WHERE ls_nummer = ?',
    [id, am, von || null, barzahler, nummer]);
}
async function fehlerSpeichern(nummer, text, am) {
  await getPool().execute('UPDATE fahrer_beleg SET lexware_fehler = ?, lexware_fehler_am = ? WHERE ls_nummer = ?', [text, am, nummer]);
}
async function bestellungSpeichern(nummer, { am = null, fehler = null }) {
  await getPool().execute('UPDATE fahrer_beleg SET bestellung_fertig_am = ?, bestellung_fehler = ? WHERE ls_nummer = ?', [am, fehler, nummer]);
}

// ── Büro-Korrektur und Storno (#669) ─────────────────────────────────────────────────────────────────────────────

/** Beleg mit Positionen (unterschriebener Stand und bisherige Korrektur), für die Korrektur. */
async function belegFuerKorrektur(nummer) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT b.ls_nummer, b.belegart, b.erstellt_am, b.storniert_am, b.lexware_id, b.lexware_sperre, g.rolle AS geraet_rolle
       FROM fahrer_beleg b LEFT JOIN fahrer_geraet g ON g.id = b.geraet_id WHERE b.ls_nummer = ?`, [nummer]);
  if (!rows[0]) return null;
  const [positionen] = await pool.execute(
    'SELECT id, artikel_nr, bezeichnung, geliefert, leergut, geliefert_korr, leergut_korr FROM fahrer_beleg_position WHERE ls_nummer = ? ORDER BY id', [nummer]);
  return { ...rows[0], positionen };
}

/**
 * Eine Transaktion mit gesperrter Belegzeile. Die Bedingungen gelten noch einmal unter der Sperre: Lieferschein, nicht
 * storniert, nicht in Lexware, keine laufende Übergabe (2 Minuten). Sonst false, ohne etwas zu ändern.
 * auchBar: beim Storno auch ein Barverkauf vom PC (#724) und eine Quittung von der Tour (#737), nie ein Barverkauf vom Lager-Tablet.
 */
async function aenderbar(nummer, jetzt, fn, { auchBar = false } = {}) {
  const art = auchBar ? "(belegart = 'LS' OR geraet_id IN (SELECT id FROM fahrer_geraet WHERE rolle <> 'lager'))" : "belegart = 'LS'";
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[b]] = await conn.execute(
      `SELECT ls_nummer FROM fahrer_beleg
        WHERE ls_nummer = ? AND ${art} AND storniert_am IS NULL AND lexware_id IS NULL
          AND (lexware_sperre IS NULL OR lexware_sperre < DATE_SUB(?, INTERVAL 2 MINUTE)) FOR UPDATE`, [nummer, jetzt]);
    if (!b) { await conn.rollback(); return false; }
    await fn(conn);
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Korrektur speichern: zeilen [{ id, geliefertKorr, leergutKorr }], dazu Protokoll. */
async function korrekturSpeichern(nummer, { zeilen, aenderungen, am, von, grund }) {
  return aenderbar(nummer, am, async (conn) => {
    for (const z of zeilen) {
      await conn.execute('UPDATE fahrer_beleg_position SET geliefert_korr = ?, leergut_korr = ? WHERE id = ? AND ls_nummer = ?',
        [z.geliefertKorr, z.leergutKorr, z.id, nummer]);
    }
    await conn.execute('UPDATE fahrer_beleg SET korrigiert_am = ?, korrigiert_von = ?, korrektur_grund = ? WHERE ls_nummer = ?', [am, von, grund, nummer]);
    await conn.execute('INSERT INTO fahrer_beleg_korrektur (ls_nummer, art, am, von, grund, aenderungen) VALUES (?, ?, ?, ?, ?, ?)',
      [nummer, 'korrektur', am, von, grund, JSON.stringify(aenderungen)]);
  });
}

/** Storno im Büro: wie der Storno am Gerät (storniert_am, storno_grund), dazu wer im Portal. */
async function stornoSpeichern(nummer, { am, von, grund }) {
  return aenderbar(nummer, am, async (conn) => {
    await conn.execute('UPDATE fahrer_beleg SET storniert_am = ?, storno_grund = ?, storno_von = ? WHERE ls_nummer = ?', [am, grund, von, nummer]);
    await conn.execute('INSERT INTO fahrer_beleg_korrektur (ls_nummer, art, am, von, grund) VALUES (?, ?, ?, ?, ?)', [nummer, 'storno', am, von, grund]);
  }, { auchBar: true });
}

module.exports = {
  berlinTagesbeginn, berlinTag, naechsterTag, liste, detail, positionenZu, vorgaenge, lagerTag, zuordnung, geraete,
  belegFuerLexware, bestelltePositionen, bestellteAusBeleg, belegeNebenPc, artikelZu, sperreSetzen, sperreLoesen, uebergabeSpeichern, fehlerSpeichern, bestellungSpeichern,
  belegFuerKorrektur, korrekturSpeichern, stornoSpeichern,
};
