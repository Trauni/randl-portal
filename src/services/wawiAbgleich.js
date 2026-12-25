/**
 * Warenwirtschaft (#682): Abgleichlauf. Jede Minute, nur wenn buchen_auto = 1 und buchen_ab gesetzt (WAWI_AUS=1 schaltet
 * ihn ab). Rechnet je Quelle Soll gegen Journal und bucht die Differenz:
 *   PR 2  Belege (LS, BV)                              utils/wawiAbgleichRegeln.js
 *   PR 3  Touren (Ladung, Zuladung, Tausch, Rückladung)         utils/wawiTourRegeln.js
 *
 * Schutz der Fahrer-App (HANDOFF-682, 3.2): Der Lauf liest fahrer_beleg, fahrer_beleg_position, fahrer_tour,
 * fahrer_stopp, fahrer_stopp_position und fahrer_ereignis nur, er schreibt nie dorthin und läuft nicht in deren
 * Transaktion. Höchstens 50 Belege und 20 Touren je Lauf, eine Verbindung zur Zeit, je Quelle eine kurze Transaktion.
 * Läuft ein Lauf noch, startet kein zweiter. Ein Fehler wird gemerkt und gemeldet, nie geworfen.
 *
 * Welche Quellen geprüft werden: ab buchen_ab (Beleg: Gerätezeit; Tour: Start, sonst Tourdatum) und
 *   - noch nie geprüft, oder
 *   - der Fingerabdruck hat sich seit der letzten Prüfung geändert, oder
 *   - zuletzt übersprungen, teilweise oder mit Fehler und seit 10 Minuten nicht mehr geprüft (Zuordnung nachgetragen?).
 */
const crypto = require('node:crypto');
const { getPool } = require('../db');
const lager = require('./wawiLager');
const { abgleichBeleg, kontextAus } = require('../utils/wawiAbgleichRegeln');
const { tauscheAnsicht, gueltigerTausch } = require('./fahrerTausche');
const { abgleichTour, ladebasisOrte } = require('../utils/wawiTourRegeln');

const STAPEL = 50;
const STAPEL_TOUREN = 20;
const WIEDER_NACH_MIN = 10;
const ZEIT = (spalte) => `COALESCE(DATE_FORMAT(${spalte}, '%Y%m%d%H%i%s'), '-')`;

// Fingerabdrücke in SQL, damit Auswahl und gespeicherter Wert dieselbe Rechnung haben
const FINGERABDRUCK_BELEG = `CONCAT(${ZEIT('b.storniert_am')}, '|', ${ZEIT('b.korrigiert_am')}, '|', COALESCE(t.fahrzeug, '-'))`;
// Tour: Status, Version (Büro ändert Stopps), Büro-Check, Fahrzeug, Ladebasis, Zuladungen, stornierte Stopps,
// Lieferscheine und Quittungen der Tour (Anzahl und jüngste Änderung, für die Rückladung).
// Tausche (#734, ohne stornierte #737) stehen nur dabei, wenn es welche gibt: So bleibt der Wert aller anderen Touren gleich und nichts wird neu geprüft
// Stornos und Korrekturen im Büro stehen aus demselben Grund extra dabei (#737): Der Eingang kommt von der Uhr der Datenbank, das
// Storno von der des Portals. Im Sommer geht die Datenbank eine Stunde vor, das Storno wäre dann nicht die jüngste Änderung
const FINGERABDRUCK_TOUR = `CONCAT(t.status, '|', t.version, '|', ${ZEIT('t.buero_check_am')}, '|', COALESCE(t.fahrzeug, '-'), '|',
  COALESCE(t.ladebasis_id, '-'), '|',
  (SELECT COUNT(*) FROM fahrer_ereignis e WHERE e.tour_id = t.id AND e.typ = 'tour.zugeladen' AND e.status = 'ok'), '|',
  (SELECT COUNT(*) FROM fahrer_stopp s WHERE s.tour_id = t.id AND s.status = 'storniert'), '|',
  (SELECT CONCAT(COUNT(*), '/', ${ZEIT('MAX(GREATEST(b.eingegangen_am, COALESCE(b.korrigiert_am, b.eingegangen_am), COALESCE(b.storniert_am, b.eingegangen_am)))')})
     FROM fahrer_beleg b WHERE b.tour_id = t.id),
  COALESCE((SELECT CONCAT('|T', COUNT(*)) FROM fahrer_ereignis x WHERE x.tour_id = t.id AND ${gueltigerTausch('x')} HAVING COUNT(*) > 0), ''),
  COALESCE((SELECT CONCAT('|K', COUNT(b.storniert_am), '/', COUNT(*), '/', ${ZEIT('MAX(GREATEST(COALESCE(b.storniert_am, b.korrigiert_am), COALESCE(b.korrigiert_am, b.storniert_am)))')})
     FROM fahrer_beleg b WHERE b.tour_id = t.id AND (b.storniert_am IS NOT NULL OR b.korrigiert_am IS NOT NULL) HAVING COUNT(*) > 0), ''))`;

let laeuft = false;
let letzterLauf = null;   // { am, belege: {...}, touren: {...}, dauerMs } oder { am, aus } / { am, fehlgeschlagen }

const leeresErgebnis = (n) => ({ geprueft: n, gebucht: 0, zeilen: 0, uebersprungen: 0, teilweise: 0, fehler: 0 });

async function merke(conn, quelle, ref, fingerabdruck, { stand, grund, zeilen }, jetzt) {
  await conn.query(
    `INSERT INTO lager_abgleich (quelle, quelle_ref, fingerabdruck, stand, grund, zeilen, geprueft_am) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE fingerabdruck = VALUES(fingerabdruck), stand = VALUES(stand), grund = VALUES(grund),
       zeilen = VALUES(zeilen), geprueft_am = VALUES(geprueft_am)`,
    [quelle, String(ref), fingerabdruck, stand, grund ? String(grund).slice(0, 500) : null, zeilen, jetzt]);
}

const gruppiere = (zeilen, feld) => {
  const m = new Map();
  for (const z of zeilen) {
    if (!m.has(z[feld])) m.set(z[feld], []);
    m.get(z[feld]).push(z);
  }
  return m;
};

function zaehle(ergebnis, r) {
  if (r.stand === 'uebersprungen') { ergebnis.uebersprungen++; return; }
  if (r.stand === 'teilweise') ergebnis.teilweise++;
  if (r.zeilen.length) { ergebnis.gebucht++; ergebnis.zeilen += r.zeilen.length; }
}

/** Je Quelle eine Transaktion: Ist lesen, rechnen, Differenz buchen, merken. Fehler bleiben bei dieser Quelle. */
async function jeQuelle(conn, { quelle, ref, fingerabdruck, ergebnis, jetzt, rechne }) {
  try {
    await conn.beginTransaction();
    const r = await rechne();
    await merke(conn, quelle, ref, fingerabdruck, { stand: r.stand, grund: r.grund, zeilen: r.zeilen.length }, jetzt);
    await conn.commit();
    zaehle(ergebnis, r);
  } catch (err) {
    await conn.rollback().catch(() => {});
    ergebnis.fehler++;
    console.error('[WaWi-Abgleich]', quelle, ref, err.message);
    await merke(conn, quelle, ref, fingerabdruck, { stand: 'fehler', grund: `Fehler: ${err.message}`, zeilen: 0 }, jetzt).catch(() => {});
  }
}

async function bucheZeilen(conn, zeilen, { quelle, ref }) {
  if (!zeilen.length) return;
  await conn.query(
    `INSERT INTO lager_bewegung (vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge,
       kunde_nr, quelle, quelle_ref, grund, von_name) VALUES ?`,
    [zeilen.map((z) => [z.vorgangId, z.wirksamAm, z.art, z.artikelId, z.artikelNr, z.lagerOrtId, z.zustand, z.menge,
      z.kundeNr ?? null, quelle, String(ref), z.grund ?? null, 'Abgleich'])]);
}

// ---------- Belege (PR 2) ----------

async function kandidatenBelege(pool, ab, jetzt, limit) {
  const wieder = new Date(jetzt.getTime() - WIEDER_NACH_MIN * 60000);
  const [rows] = await pool.query(
    `SELECT b.ls_nummer, b.belegart, b.geraet_id, b.tour_id, b.kunde_nr, b.erstellt_am, b.storniert_am, b.korrigiert_am,
            b.lager_ort_id, g.rolle AS geraet_rolle, a.grund, t.fahrzeug, ${FINGERABDRUCK_BELEG} AS fingerabdruck
       FROM fahrer_beleg b
       LEFT JOIN fahrer_tour t ON t.id = b.tour_id
       LEFT JOIN fahrer_geraet g ON g.id = b.geraet_id
       LEFT JOIN lager_abgleich a ON a.quelle = 'beleg' AND a.quelle_ref = b.ls_nummer
      WHERE b.erstellt_am >= ?
        AND (a.quelle_ref IS NULL OR a.fingerabdruck <> ${FINGERABDRUCK_BELEG}
             OR (a.stand <> 'gebucht' AND a.geprueft_am < ?))
      ORDER BY b.erstellt_am, b.ls_nummer
      LIMIT ?`, [ab, wieder, limit]);
  return rows;
}

async function belegeAbgleichen(conn, belege, { artikel, kontext, jetzt }) {
  const ergebnis = leeresErgebnis(belege.length);
  if (!belege.length) return ergebnis;
  const [positionen] = await conn.query(
    `SELECT ls_nummer, artikel_nr, geliefert, leergut, geliefert_korr, leergut_korr
       FROM fahrer_beleg_position WHERE ls_nummer IN (?) ORDER BY id`, [belege.map((b) => b.ls_nummer)]);
  const jeBeleg = gruppiere(positionen, 'ls_nummer');
  for (const beleg of belege) {
    await jeQuelle(conn, { quelle: 'beleg', ref: beleg.ls_nummer, fingerabdruck: beleg.fingerabdruck, ergebnis, jetzt, rechne: async () => {
      const [ist] = await conn.query(
        `SELECT artikel_id, MAX(artikel_nr) AS artikel_nr, lager_ort_id, zustand, kunde_nr, SUM(menge) AS menge
           FROM lager_bewegung WHERE quelle = 'beleg' AND quelle_ref = ?
          GROUP BY artikel_id, lager_ort_id, zustand, kunde_nr`, [beleg.ls_nummer]);
      const r = abgleichBeleg({ beleg, positionen: jeBeleg.get(beleg.ls_nummer) || [], artikel, kontext, ist, jetzt });
      const vorgangId = crypto.randomUUID();
      const grund = beleg.storniert_am ? 'Storno' : beleg.korrigiert_am && r.art === 'korrektur' ? 'Büro-Korrektur' : null;
      await bucheZeilen(conn, r.zeilen.map((z) => ({ ...z, vorgangId, wirksamAm: r.wirksamAm, art: r.art, grund })), { quelle: 'beleg', ref: beleg.ls_nummer });
      return r;
    } });
  }
  return ergebnis;
}

// ---------- Touren (PR 3) ----------

async function kandidatenTouren(pool, ab, jetzt, limit) {
  const wieder = new Date(jetzt.getTime() - WIEDER_NACH_MIN * 60000);
  // Auch schon gebuchte Touren, die nicht mehr geladen sind (zurückgesetzt): dann bucht die Differenz alles zurück
  const [rows] = await pool.query(
    `SELECT t.id, t.datum, t.status, t.version, t.fahrzeug, t.ladebasis_id, t.gestartet_am, t.buero_check_am,
            ${FINGERABDRUCK_TOUR} AS fingerabdruck
       FROM fahrer_tour t
       LEFT JOIN lager_abgleich a ON a.quelle = 'tour' AND a.quelle_ref = CAST(t.id AS CHAR)
      WHERE COALESCE(t.gestartet_am, t.datum) >= ?
        AND (t.status IN ('unterwegs', 'beendet') OR (t.status = 'storniert' AND t.gestartet_am IS NOT NULL) OR a.quelle_ref IS NOT NULL
             OR (t.status = 'storniert' AND EXISTS (SELECT 1 FROM fahrer_ereignis x WHERE x.tour_id = t.id AND ${gueltigerTausch('x')})))
        AND (a.quelle_ref IS NULL OR a.fingerabdruck <> ${FINGERABDRUCK_TOUR}
             OR (a.stand <> 'gebucht' AND a.geprueft_am < ?))
      ORDER BY COALESCE(t.gestartet_am, t.datum), t.id
      LIMIT ?`, [ab, wieder, limit]);
  return rows;
}

/** Stopps mit Positionen, Zuladungen, Tausche, Belege mit Positionen: wenige Abfragen für den ganzen Stapel. */
async function tourDaten(conn, ids) {
  const [stopps] = await conn.query('SELECT id, tour_id, status FROM fahrer_stopp WHERE tour_id IN (?) ORDER BY tour_id, reihenfolge', [ids]);
  const [stoppPos] = await conn.query(
    `SELECT p.stopp_id, p.artikel_nr, p.soll_menge FROM fahrer_stopp_position p JOIN fahrer_stopp s ON s.id = p.stopp_id
      WHERE s.tour_id IN (?) ORDER BY p.id`, [ids]);
  const [zuladungen] = await conn.query(
    `SELECT uuid, tour_id, geraet_zeit, payload FROM fahrer_ereignis
      WHERE typ = 'tour.zugeladen' AND status = 'ok' AND tour_id IN (?) ORDER BY id`, [ids]);
  const [tauschZeilen] = await conn.query(
    `SELECT ev.uuid, ev.tour_id, ev.stopp_id, ev.geraet_zeit, ev.payload FROM fahrer_ereignis ev
      WHERE ${gueltigerTausch('ev')} AND ev.tour_id IN (?) ORDER BY ev.id`, [ids]);
  const [belege] = await conn.query(
    `SELECT ls_nummer, belegart, geraet_id, tour_id, kunde_nr, erstellt_am, storniert_am, korrigiert_am
       FROM fahrer_beleg WHERE tour_id IN (?)`, [ids]);
  const [belegPos] = belege.length ? await conn.query(
    `SELECT ls_nummer, artikel_nr, geliefert, leergut, geliefert_korr, leergut_korr
       FROM fahrer_beleg_position WHERE ls_nummer IN (?) ORDER BY id`, [belege.map((b) => b.ls_nummer)]) : [[]];
  // Wo sind die Quittungen schon gebucht? Vor #736 war das ein Lager statt des Fahrzeugs
  const quittungen = belege.filter((b) => b.belegart === 'BV').map((b) => b.ls_nummer);
  const [belegIst] = quittungen.length ? await conn.query(
    `SELECT quelle_ref, artikel_id, zustand, lager_ort_id, SUM(menge) AS menge
       FROM lager_bewegung WHERE quelle = 'beleg' AND quelle_ref IN (?)
      GROUP BY quelle_ref, artikel_id, zustand, lager_ort_id`, [quittungen]) : [[]];
  const [vermerke] = quittungen.length ? await conn.query(
    "SELECT quelle_ref, grund FROM lager_abgleich WHERE quelle = 'beleg' AND quelle_ref IN (?)", [quittungen]) : [[]];
  const grundJeBeleg = new Map(vermerke.map((v) => [v.quelle_ref, v.grund]));

  const posJeStopp = gruppiere(stoppPos, 'stopp_id');
  const posJeBeleg = gruppiere(belegPos, 'ls_nummer');
  const istJeBeleg = gruppiere(belegIst, 'quelle_ref');
  const stoppsJeTour = gruppiere(stopps.map((s) => ({ ...s, positionen: posJeStopp.get(s.id) || [] })), 'tour_id');
  const zuJeTour = gruppiere(zuladungen, 'tour_id');
  const tauschJeTour = gruppiere(tauschZeilen, 'tour_id');
  const tauscheVon = (id) => tauscheAnsicht(tauschJeTour.get(id) || []).tausche.map((t) => ({
    id: t.id, zeit: t.zeit ? new Date(t.zeit) : null, positionen: t.positionen.map((p) => ({ artikel_nr: p.artikelNr, voll: p.voll, defekt: p.defekt })) }));
  const belegeJeTour = gruppiere(belege.map((b) => ({ ...b, positionen: posJeBeleg.get(b.ls_nummer) || [], ist: istJeBeleg.get(b.ls_nummer) || [], grund: grundJeBeleg.get(b.ls_nummer) || null })), 'tour_id');
  return (id) => ({ stopps: stoppsJeTour.get(id) || [], zuladungen: zuJeTour.get(id) || [], tausche: tauscheVon(id), belege: belegeJeTour.get(id) || [] });
}

async function tourenAbgleichen(conn, touren, { artikel, kontext, jetzt }) {
  const ergebnis = leeresErgebnis(touren.length);
  if (!touren.length) return ergebnis;
  const daten = await tourDaten(conn, touren.map((t) => t.id));
  for (const tour of touren) {
    await jeQuelle(conn, { quelle: 'tour', ref: tour.id, fingerabdruck: tour.fingerabdruck, ergebnis, jetzt, rechne: async () => {
      const [ist] = await conn.query(
        `SELECT grund, artikel_id, MAX(artikel_nr) AS artikel_nr, lager_ort_id, zustand, SUM(menge) AS menge
           FROM lager_bewegung WHERE quelle = 'tour' AND quelle_ref = ?
          GROUP BY grund, artikel_id, lager_ort_id, zustand`, [String(tour.id)]);
      const r = abgleichTour({ tour, ...daten(tour.id) }, artikel, kontext, ist, jetzt);
      const vorgaenge = {};
      await bucheZeilen(conn, r.zeilen.map((z) => ({
        ...z,
        vorgangId: (vorgaenge[z.teil] ||= crypto.randomUUID()),
        wirksamAm: r.wirksam[z.teil] || jetzt,
        grund: z.grundText,
      })), { quelle: 'tour', ref: tour.id });
      return r;
    } });
  }
  return ergebnis;
}

// ---------- Lauf ----------

/** Ein Durchgang: erst Belege, dann Touren. Gibt eine Zusammenfassung zurück. */
async function laufAlles({ pool = getPool(), jetzt = new Date(), limit = STAPEL, limitTouren = STAPEL_TOUREN } = {}) {
  const schalter = await lager.schalter(pool);
  if (schalter.werte.buchen_auto !== '1' || !schalter.werte.buchen_ab) return { aus: true };
  const ab = schalter.werte.buchen_ab;

  const belege = await kandidatenBelege(pool, ab, jetzt, limit);
  const touren = limitTouren > 0 ? await kandidatenTouren(pool, ab, jetzt, limitTouren) : [];
  if (!belege.length && !touren.length) return { belege: leeresErgebnis(0), touren: leeresErgebnis(0) };

  const conn = await pool.getConnection();
  try {
    const artikel = await lager.artikelKarte(conn);
    const orte = await lager.orte(conn);
    const kontext = { ...kontextAus(orte, { standardLagerId: schalter.werte.standard_lager_id }), ladebasisOrte: ladebasisOrte(orte) };
    const ctx = { artikel, kontext, jetzt };
    return { belege: await belegeAbgleichen(conn, belege, ctx), touren: await tourenAbgleichen(conn, touren, ctx) };
  } finally {
    conn.release();
  }
}

/** Nur Belege (PR 2, für Tests und Aufrufer von damals). */
async function laufBelege(opts = {}) {
  const r = await laufAlles({ ...opts, limitTouren: 0 });
  return r.aus ? r : r.belege;
}

/** Ein Lauf mit Sperre und Protokoll; wirft nie. */
async function einLauf(opts = {}) {
  if (laeuft) return { laeuftSchon: true };
  if (lager.ausGeschaltet()) { letzterLauf = { am: new Date(), aus: true }; return letzterLauf; }
  laeuft = true;
  const start = Date.now();
  try {
    const r = await laufAlles(opts);
    letzterLauf = { am: new Date(), ...r, dauerMs: Date.now() - start };
    if (r.belege?.gebucht || r.belege?.fehler || r.touren?.gebucht || r.touren?.fehler) console.log('[WaWi-Abgleich]', JSON.stringify(r));
    if (r.belege?.gebucht || r.touren?.gebucht) require('./wawiWarnung').pruefeBald();   // Minderbestand (PR 5)
    return letzterLauf;
  } catch (err) {
    console.error('[WaWi-Abgleich] Lauf fehlgeschlagen:', err.message);
    letzterLauf = { am: new Date(), fehlgeschlagen: err.message };
    return letzterLauf;
  } finally {
    laeuft = false;
  }
}

/** Was nicht (ganz) gebucht ist, dazu Hinweise der letzten 14 Tage (für „Zu erledigen“ und die Einstellungsseite). */
async function offene(limit = 200) {
  const [rows] = await getPool().query(
    `SELECT quelle, quelle_ref, stand, grund, geprueft_am FROM lager_abgleich
      WHERE stand <> 'gebucht' OR (grund IS NOT NULL AND geprueft_am >= NOW() - INTERVAL 14 DAY)
      ORDER BY stand = 'gebucht', geprueft_am DESC LIMIT ?`, [limit]);
  const [zahlen] = await getPool().query(
    `SELECT quelle, SUM(stand = 'gebucht') AS gebucht, SUM(stand = 'teilweise') AS teilweise, SUM(stand = 'uebersprungen') AS uebersprungen,
            SUM(stand = 'fehler') AS fehler FROM lager_abgleich GROUP BY quelle`);
  const leer = { gebucht: 0, teilweise: 0, uebersprungen: 0, fehler: 0 };
  const jeQuelleZahl = { beleg: { ...leer }, tour: { ...leer } };
  for (const z of zahlen) jeQuelleZahl[z.quelle] = Object.fromEntries(Object.keys(leer).map((k) => [k, Number(z[k]) || 0]));
  return { offen: rows, zahlen: jeQuelleZahl };
}

function status() { return { laeuft, letzterLauf }; }

function starteZeitplan() {
  const cron = require('node-cron');
  cron.schedule('* * * * *', () => { einLauf(); });
  console.log('[WaWi-Abgleich] Zeitplan aktiv (jede Minute, bucht nur mit Schalter buchen_auto)');
}

module.exports = { laufAlles, laufBelege, einLauf, offene, status, starteZeitplan, STAPEL, STAPEL_TOUREN };
