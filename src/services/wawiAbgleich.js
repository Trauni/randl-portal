/**
 * Warenwirtschaft (#682, PR 2): Abgleichlauf Belege. Jede Minute, nur wenn buchen_auto = 1 und buchen_ab gesetzt
 * (WAWI_AUS=1 schaltet ihn ab). Rechnet je Beleg Soll gegen Journal und bucht die Differenz (utils/wawiAbgleichRegeln.js).
 *
 * Schutz der Fahrer-App (HANDOFF-682, 3.2): Der Lauf liest fahrer_beleg, fahrer_beleg_position und fahrer_tour nur,
 * er schreibt nie dorthin und läuft nicht in deren Transaktion. Höchstens 50 Belege je Lauf, eine Verbindung, je Beleg
 * eine kurze Transaktion. Läuft ein Lauf noch, startet kein zweiter. Ein Fehler wird gemerkt und gemeldet, nie geworfen.
 *
 * Welche Belege geprüft werden: erstellt (Gerätezeit) ab buchen_ab und
 *   - noch nie geprüft, oder
 *   - Storno, Korrektur oder Fahrzeug der Tour haben sich seit der letzten Prüfung geändert (Fingerabdruck), oder
 *   - zuletzt übersprungen, teilweise oder mit Fehler und seit 10 Minuten nicht mehr geprüft (Zuordnung nachgetragen?).
 */
const crypto = require('node:crypto');
const { getPool } = require('../db');
const lager = require('./wawiLager');
const { abgleichBeleg, kontextAus } = require('../utils/wawiAbgleichRegeln');

const STAPEL = 50;
const WIEDER_NACH_MIN = 10;

// Fingerabdruck in SQL, damit Auswahl und gespeicherter Wert dieselbe Rechnung haben
const FINGERABDRUCK = `CONCAT(COALESCE(DATE_FORMAT(b.storniert_am, '%Y%m%d%H%i%s'), '-'), '|',
  COALESCE(DATE_FORMAT(b.korrigiert_am, '%Y%m%d%H%i%s'), '-'), '|', COALESCE(t.fahrzeug, '-'))`;

let laeuft = false;
let letzterLauf = null;   // { am, geprueft, gebucht, zeilen, uebersprungen, teilweise, fehler, dauerMs } oder { am, aus } / { am, fehler }

async function kandidaten(pool, ab, jetzt, limit) {
  const wieder = new Date(jetzt.getTime() - WIEDER_NACH_MIN * 60000);
  const [rows] = await pool.query(
    `SELECT b.ls_nummer, b.belegart, b.geraet_id, b.tour_id, b.kunde_nr, b.erstellt_am, b.storniert_am, b.korrigiert_am,
            t.fahrzeug, ${FINGERABDRUCK} AS fingerabdruck
       FROM fahrer_beleg b
       LEFT JOIN fahrer_tour t ON t.id = b.tour_id
       LEFT JOIN lager_abgleich a ON a.quelle = 'beleg' AND a.quelle_ref = b.ls_nummer
      WHERE b.erstellt_am >= ?
        AND (a.quelle_ref IS NULL OR a.fingerabdruck <> ${FINGERABDRUCK}
             OR (a.stand <> 'gebucht' AND a.geprueft_am < ?))
      ORDER BY b.erstellt_am, b.ls_nummer
      LIMIT ?`, [ab, wieder, limit]);
  return rows;
}

async function merke(conn, beleg, { stand, grund, zeilen }, jetzt) {
  await conn.query(
    `INSERT INTO lager_abgleich (quelle, quelle_ref, fingerabdruck, stand, grund, zeilen, geprueft_am) VALUES ('beleg', ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE fingerabdruck = VALUES(fingerabdruck), stand = VALUES(stand), grund = VALUES(grund),
       zeilen = VALUES(zeilen), geprueft_am = VALUES(geprueft_am)`,
    [beleg.ls_nummer, beleg.fingerabdruck, stand, grund ? String(grund).slice(0, 500) : null, zeilen, jetzt]);
}

/** Ein Durchgang über höchstens `limit` Belege. Gibt eine Zusammenfassung zurück. */
async function laufBelege({ pool = getPool(), jetzt = new Date(), limit = STAPEL } = {}) {
  const schalter = await lager.schalter(pool);
  if (schalter.werte.buchen_auto !== '1' || !schalter.werte.buchen_ab) return { aus: true };

  const belege = await kandidaten(pool, schalter.werte.buchen_ab, jetzt, limit);
  const ergebnis = { geprueft: belege.length, gebucht: 0, zeilen: 0, uebersprungen: 0, teilweise: 0, fehler: 0 };
  if (!belege.length) return ergebnis;

  const [artikel, orte, positionen] = await Promise.all([
    lager.artikelKarte(pool),
    lager.orte(pool),
    pool.query(`SELECT ls_nummer, artikel_nr, geliefert, leergut, geliefert_korr, leergut_korr
                  FROM fahrer_beleg_position WHERE ls_nummer IN (?) ORDER BY id`, [belege.map((b) => b.ls_nummer)]).then(([r]) => r),
  ]);
  const kontext = kontextAus(orte, { standardLagerId: schalter.werte.standard_lager_id });
  const jeBeleg = new Map();
  for (const p of positionen) {
    if (!jeBeleg.has(p.ls_nummer)) jeBeleg.set(p.ls_nummer, []);
    jeBeleg.get(p.ls_nummer).push(p);
  }

  const conn = await pool.getConnection();
  try {
    for (const beleg of belege) {
      try {
        await conn.beginTransaction();
        const [ist] = await conn.query(
          `SELECT artikel_id, MAX(artikel_nr) AS artikel_nr, lager_ort_id, zustand, kunde_nr, SUM(menge) AS menge
             FROM lager_bewegung WHERE quelle = 'beleg' AND quelle_ref = ?
            GROUP BY artikel_id, lager_ort_id, zustand, kunde_nr`, [beleg.ls_nummer]);
        const r = abgleichBeleg({ beleg, positionen: jeBeleg.get(beleg.ls_nummer) || [], artikel, kontext, ist, jetzt });
        if (r.zeilen.length) {
          const vorgangId = crypto.randomUUID();
          await conn.query(
            `INSERT INTO lager_bewegung (vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge,
               kunde_nr, quelle, quelle_ref, grund, von_name) VALUES ?`,
            [r.zeilen.map((z) => [vorgangId, r.wirksamAm, r.art, z.artikelId, z.artikelNr, z.lagerOrtId, z.zustand, z.menge,
              z.kundeNr, 'beleg', beleg.ls_nummer, beleg.storniert_am ? 'Storno' : beleg.korrigiert_am && r.art === 'korrektur' ? 'Büro-Korrektur' : null, 'Abgleich'])]);
        }
        await merke(conn, beleg, { stand: r.stand, grund: r.grund, zeilen: r.zeilen.length }, jetzt);
        await conn.commit();
        if (r.stand === 'uebersprungen') ergebnis.uebersprungen++;
        else {
          if (r.stand === 'teilweise') ergebnis.teilweise++;
          if (r.zeilen.length) { ergebnis.gebucht++; ergebnis.zeilen += r.zeilen.length; }
        }
      } catch (err) {
        await conn.rollback().catch(() => {});
        ergebnis.fehler++;
        console.error('[WaWi-Abgleich] Beleg', beleg.ls_nummer, err.message);
        await merke(conn, beleg, { stand: 'fehler', grund: `Fehler: ${err.message}`, zeilen: 0 }, jetzt).catch(() => {});
      }
    }
  } finally {
    conn.release();
  }
  return ergebnis;
}

/** Ein Lauf mit Sperre und Protokoll; wirft nie. */
async function einLauf(opts = {}) {
  if (laeuft) return { laeuftSchon: true };
  if (lager.ausGeschaltet()) { letzterLauf = { am: new Date(), aus: true }; return letzterLauf; }
  laeuft = true;
  const start = Date.now();
  try {
    const r = await laufBelege(opts);
    letzterLauf = { am: new Date(), ...r, dauerMs: Date.now() - start };
    if (r.gebucht || r.fehler) console.log('[WaWi-Abgleich]', JSON.stringify(r));
    return letzterLauf;
  } catch (err) {
    console.error('[WaWi-Abgleich] Lauf fehlgeschlagen:', err.message);
    letzterLauf = { am: new Date(), fehlgeschlagen: err.message };
    return letzterLauf;
  } finally {
    laeuft = false;
  }
}

/** Was nicht (ganz) gebucht ist, für „Zu erledigen“ und die Einstellungsseite. */
async function offeneBelege(limit = 200) {
  const [rows] = await getPool().query(
    `SELECT quelle_ref AS ls_nummer, stand, grund, geprueft_am FROM lager_abgleich
      WHERE quelle = 'beleg' AND stand <> 'gebucht' ORDER BY geprueft_am DESC LIMIT ?`, [limit]);
  const [[zahl]] = await getPool().query(
    `SELECT SUM(stand = 'gebucht') AS gebucht, SUM(stand = 'teilweise') AS teilweise, SUM(stand = 'uebersprungen') AS uebersprungen,
            SUM(stand = 'fehler') AS fehler FROM lager_abgleich WHERE quelle = 'beleg'`);
  return { belege: rows, zahlen: Object.fromEntries(Object.entries(zahl).map(([k, v]) => [k, Number(v) || 0])) };
}

function status() { return { laeuft, letzterLauf }; }

function starteZeitplan() {
  const cron = require('node-cron');
  cron.schedule('* * * * *', () => { einLauf(); });
  console.log('[WaWi-Abgleich] Zeitplan aktiv (jede Minute, bucht nur mit Schalter buchen_auto)');
}

module.exports = { laufBelege, einLauf, offeneBelege, status, starteZeitplan, STAPEL };
