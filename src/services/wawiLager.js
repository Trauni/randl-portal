/**
 * Warenwirtschaft (#682, PR 1): Schalter, Lagerorte, Buchen von Hand, Bestand und Journal.
 *
 * Bestand = Summe der Zeilen in lager_bewegung je Artikel, Ort und Zustand. Es gibt keine zweite Bestandstabelle.
 * Rechenregeln stehen in src/utils/wawiRegeln.js (ohne Datenbank, mit Tests); hier wird nur gelesen und geschrieben.
 * Liest gas_artikel und fahrer_ladebasis, schreibt nur in wawi_einstellung, lager_ort und lager_bewegung.
 * Eine Verbindung je Buchung, kurze Transaktion; die beteiligten Lagerorte werden gesperrt, damit zwei Inventuren
 * am selben Ort nicht gegeneinander rechnen.
 */
const crypto = require('node:crypto');
const { getPool } = require('../db');
const R = require('../utils/wawiRegeln');
const I = require('../utils/wawiInventurRegeln');
const RR = require('../utils/wawiReservierRegeln');
const A = require('../utils/wawiArtikelRegeln');

const ausGeschaltet = () => process.env.WAWI_AUS === '1';

async function schalter(pool = getPool()) {
  const [rows] = await pool.query('SELECT schluessel, wert FROM wawi_einstellung');
  const s = R.wirksameSchalter(rows, { aus: ausGeschaltet() });
  R.setzeTypenMitBestand(s.werte.bestand_typen);   // „Bestand führen je Typ“ gilt für fuehrtBestand() im ganzen Prozess
  return s;
}

/** Gespeicherte Werte (ohne WAWI_AUS) für die Einstellungsseite. */
async function schalterGespeichert() {
  const [rows] = await getPool().query('SELECT schluessel, wert, geaendert_von, geaendert_am FROM wawi_einstellung');
  return rows;
}

async function setzeSchalter(schluessel, wert, von) {
  const w = R.pruefeSchalter(schluessel, wert);
  if (schluessel === 'standard_lager_id' && w) {
    const [o] = await getPool().query('SELECT art FROM lager_ort WHERE id = ?', [Number(w)]);
    if (!o.length) throw new R.WawiFehler('Lagerort gibt es nicht');
    if (!R.hatBestand(o[0])) throw new R.WawiFehler('Standard-Lager muss ein Lager mit eigenem Bestand sein');
  }
  await getPool().query(
    `INSERT INTO wawi_einstellung (schluessel, wert, geaendert_von) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE wert = VALUES(wert), geaendert_von = VALUES(geaendert_von)`, [schluessel, w, von || null]);
  if (schluessel === 'bestand_typen') R.setzeTypenMitBestand(w);
}

const ORT_SPALTEN = 'id, schluessel, name, art, sparte_gruppe_id, ladebasis_id, fahrzeug, geraet_id, aktiv, sortierung, gezaehlt_am, gezaehlt_von, inventur_tage';

async function orte(conn = getPool()) {
  const [rows] = await conn.query(`SELECT ${ORT_SPALTEN} FROM lager_ort ORDER BY sortierung, name`);
  return rows;
}

async function ortNachId(id) {
  const [rows] = await getPool().query(`SELECT ${ORT_SPALTEN} FROM lager_ort WHERE id = ?`, [Number(id)]);
  return rows[0] || null;
}

/** Ein Lager-Tablet gehört höchstens zu einem Lagerort. */
async function pruefeGeraetFrei(geraetId, ausserOrtId = null) {
  if (geraetId == null) return;
  const [rows] = await getPool().query('SELECT name FROM lager_ort WHERE geraet_id = ? AND id <> ?', [geraetId, ausserOrtId ?? 0]);
  if (rows.length) throw new R.WawiFehler(`Das Gerät ist schon ${rows[0].name} zugeordnet`);
}

async function legeOrtAn(eingabe) {
  const w = R.pruefeOrt(eingabe, { neu: true });
  await pruefeGeraetFrei(w.geraet_id ?? null);
  const basis = R.ortSchluessel(w.name);
  const [vorhanden] = await getPool().query('SELECT schluessel FROM lager_ort WHERE schluessel LIKE ?', [`${basis}%`]);
  const belegt = new Set(vorhanden.map((r) => r.schluessel));
  let schluessel = basis;
  for (let i = 2; belegt.has(schluessel); i++) schluessel = `${basis}-${i}`;
  const [[{ s }]] = await getPool().query('SELECT COALESCE(MAX(sortierung), 0) + 10 AS s FROM lager_ort WHERE art <> \'zaehler\'');
  const [r] = await getPool().query(
    'INSERT INTO lager_ort (schluessel, name, art, ladebasis_id, fahrzeug, geraet_id, sortierung, inventur_tage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [schluessel, w.name, w.art, w.ladebasis_id ?? null, w.fahrzeug ?? null, w.geraet_id ?? null, w.sortierung ?? s, w.inventur_tage ?? null]);
  return ortNachId(r.insertId);
}

async function aendereOrt(id, eingabe) {
  const alt = await ortNachId(id);
  if (!alt) return null;
  const w = R.pruefeOrt(eingabe, { neu: false });
  // Zähler bleiben, wie sie sind (Name und Aktiv änderbar, die Art nicht)
  if (alt.art === 'zaehler' && 'art' in w) delete w.art;
  if ('geraet_id' in w) await pruefeGeraetFrei(w.geraet_id, alt.id);
  if ('art' in w && w.art !== alt.art) {
    const [[{ n }]] = await getPool().query('SELECT COUNT(*) AS n FROM lager_bewegung WHERE lager_ort_id = ?', [alt.id]);
    if (Number(n)) throw new R.WawiFehler('Die Art lässt sich nicht mehr ändern, es gibt schon Buchungen an diesem Ort');
  }
  const felder = Object.keys(w);
  if (felder.length) await getPool().query(`UPDATE lager_ort SET ${felder.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`, [...felder.map((f) => w[f]), alt.id]);
  return ortNachId(alt.id);
}

const ARTIKEL_SPALTEN = 'id, artikel_nr, bezeichnung, typ, gasart, pfand_artikel_nr, kaufflasche_artikel_nr, bestand_fuehren, aktiv, ek_gruppe, kg_fuellung, fuellgewicht_kg, fuellmenge, fuellmenge_einheit';

/** Alle Stamm-Artikel als Karte nach Nummer (für die Regeln). */
async function artikelKarte(conn = getPool()) {
  const [rows] = await conn.query(`SELECT ${ARTIKEL_SPALTEN} FROM gas_artikel`);
  return Object.fromEntries(rows.map((a) => [a.artikel_nr, a]));
}

/** Geräte der Fahrer-App, nur lesen: für die Zuordnung Lager-Tablet → Lagerort (BV-Belege, #682 PR 2). */
async function geraete() {
  const [rows] = await getPool().query('SELECT id, kennung, rolle, bezeichnung, gesperrt_am FROM fahrer_geraet ORDER BY rolle, kennung');
  return rows.map((g) => ({ id: g.id, kennung: g.kennung, rolle: g.rolle, bezeichnung: g.bezeichnung, gesperrt: !!g.gesperrt_am }));
}

/** Fahrzeugtexte der Touren der letzten 60 Tage, nur lesen: für „Fahrzeug als Lagerort anlegen“ (#682 PR 3). */
async function fahrzeugTexte() {
  const [rows] = await getPool().query(
    `SELECT fahrzeug, COUNT(*) AS touren, MAX(datum) AS zuletzt FROM fahrer_tour
      WHERE fahrzeug IS NOT NULL AND TRIM(fahrzeug) <> '' AND datum >= CURDATE() - INTERVAL 60 DAY
      GROUP BY fahrzeug ORDER BY touren DESC, fahrzeug`);
  return rows.map((r) => ({ fahrzeug: r.fahrzeug, touren: Number(r.touren), zuletzt: r.zuletzt }));
}

/** Artikel, die Bestand führen, für die Auswahl beim Buchen. */
async function artikelMitBestand() {
  const karte = await artikelKarte();
  return Object.values(karte).filter(R.fuehrtBestand)
    .map((a) => ({ id: a.id, artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, gasart: a.gasart, aktiv: !!a.aktiv,
      pfand_artikel_nr: a.pfand_artikel_nr || null, leergut_artikel_nr: a.typ === 'F' ? R.leergutArtikelNr(a) : null, zustaende: R.zustaendeVon(a), defektMoeglich: R.kannDefekt(a) }))
    .sort((x, y) => x.artikel_nr.localeCompare(y.artikel_nr));
}

async function summen(conn, ortIds) {
  if (!ortIds.length) return [];
  const [rows] = await conn.query(
    `SELECT artikel_id, lager_ort_id, zustand, SUM(menge) AS menge FROM lager_bewegung
      WHERE lager_ort_id IN (?) GROUP BY artikel_id, lager_ort_id, zustand`, [ortIds]);
  return rows;
}

/** Bestand je Artikel an einem Ort: [{ artikel_nr, bezeichnung, typ, gasart, voll, leer, stueck, defekt, letzte }] */
async function bestand(ortId) {
  const [rows] = await getPool().query(
    `SELECT b.artikel_id, MAX(b.artikel_nr) AS artikel_nr_abbild, a.artikel_nr, a.bezeichnung, a.typ, a.gasart,
            SUM(CASE WHEN b.zustand = 'voll' THEN b.menge ELSE 0 END) AS voll,
            SUM(CASE WHEN b.zustand = 'leer' THEN b.menge ELSE 0 END) AS leer,
            SUM(CASE WHEN b.zustand = 'stueck' THEN b.menge ELSE 0 END) AS stueck,
            SUM(CASE WHEN b.zustand = 'defekt' THEN b.menge ELSE 0 END) AS defekt,
            MAX(b.gebucht_am) AS letzte
       FROM lager_bewegung b LEFT JOIN gas_artikel a ON a.id = b.artikel_id
      WHERE b.lager_ort_id = ?
      GROUP BY b.artikel_id, a.artikel_nr, a.bezeichnung, a.typ, a.gasart
      ORDER BY COALESCE(a.artikel_nr, MAX(b.artikel_nr))`, [Number(ortId)]);
  return rows.map((r) => ({
    artikel_id: r.artikel_id, artikel_nr: r.artikel_nr || r.artikel_nr_abbild, bezeichnung: r.bezeichnung || '(nicht mehr im Stamm)',
    typ: r.typ, gasart: r.gasart, voll: Number(r.voll), leer: Number(r.leer), stueck: Number(r.stueck), defekt: Number(r.defekt) || 0, letzte: r.letzte,
  }));
}

/** Zahl der Artikel mit Bestand je Ort (für die Auswahl oben auf der Bestandsseite). */
async function ortUebersicht() {
  const [rows] = await getPool().query(
    `SELECT lager_ort_id, COUNT(DISTINCT artikel_id) AS artikel, SUM(menge < 0) AS negativ_zeilen
       FROM (SELECT lager_ort_id, artikel_id, zustand, SUM(menge) AS menge FROM lager_bewegung GROUP BY lager_ort_id, artikel_id, zustand HAVING SUM(menge) <> 0) s
      GROUP BY lager_ort_id`);
  return Object.fromEntries(rows.map((r) => [r.lager_ort_id, { artikel: Number(r.artikel), negativ: Number(r.negativ_zeilen) }]));
}

const text = (v, max) => {
  const t = String(v ?? '').trim();
  if (t.length > max) throw new R.WawiFehler(`höchstens ${max} Zeichen`);
  return t || null;
};

/** Fachliches Datum: leer = jetzt; sonst JJJJ-MM-TT, nicht in der Zukunft. */
function wirksamAm(datum, jetzt = new Date()) {
  if (!datum) return jetzt;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(datum))) throw new R.WawiFehler('Datum als JJJJ-MM-TT');
  const [j, m, t] = String(datum).split('-').map(Number);
  const d = new Date(j, m - 1, t, 12, 0, 0);
  if (Number.isNaN(d.getTime()) || d.getDate() !== t) throw new R.WawiFehler('Datum ungültig');
  const heute = new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate());
  if (d >= new Date(heute.getTime() + 86400000)) throw new R.WawiFehler('Datum liegt in der Zukunft');
  if (d.toDateString() === jetzt.toDateString()) return jetzt;
  return d;
}

/** Kopfangaben einer Buchung in die Spalten des Journals. */
function kopfSpalten(e) {
  if (e.art === 'eingang') {
    const lieferant = text(e.lieferant, 120);
    return { quelle: 'hand', quelle_ref: text(e.lieferschein, 60), grund: lieferant ? `Lieferant: ${lieferant}` : null, kunde_nr: null };
  }
  if (e.art === 'abgang') return { quelle: 'hand', quelle_ref: text(e.beleg, 60), kunde_nr: text(e.kunde, 20), grund: text(e.anlass, 200) };
  if (e.art === 'umlagerung') return { quelle: 'hand', quelle_ref: null, kunde_nr: null, grund: text(e.anlass, 200) };
  if (e.art === 'eigenverbrauch') {
    const bereich = String(e.bereich || '').trim();
    if (!R.BEREICHE[bereich]) throw new R.WawiFehler(`Für welchen Bereich? ${Object.values(R.BEREICHE).join(', ')}`);
    const von = text(e.entnommenVon, 120);
    return { quelle: 'hand', quelle_ref: null, kunde_nr: null, bereich, zweck: text(e.zweck, 200), grund: von ? `entnommen von ${von}` : null };
  }
  if (e.art === 'schwund') {
    const grund = text(e.grund, 180);
    if (!grund) throw new R.WawiFehler('Grund fehlt (zum Beispiel „Ventil defekt“ oder „nach Fest nicht zurück“)');
    return { quelle: 'hand', quelle_ref: text(e.projekt, 60), kunde_nr: null, grund };
  }
  if (e.art === 'tausch') return { quelle: 'hand', quelle_ref: text(e.beleg, 60), kunde_nr: text(e.kunde, 20), grund: 'Tausch defekt' };
  if (e.art === 'anlieferant') {
    const lieferant = text(e.lieferant, 120);
    return { quelle: 'hand', quelle_ref: text(e.lieferschein, 60), kunde_nr: null, grund: `Defekt an Lieferant${lieferant ? `: ${lieferant}` : ''}` };
  }
  const von = text(e.gezaehltVon, 120);
  return { quelle: 'inventur', quelle_ref: null, kunde_nr: null, grund: von ? `gezählt von ${von}` : null };
}

/**
 * Inventur als Datensatz (PR 7) und „davon reserviert“ als Reservierung von Hand je Artikel und Ort
 * (Kennung zaehlung-<Ort>, fällig in 7 Tagen, damit sie bis zur nächsten Wochenzählung trägt). 0 hebt sie auf.
 */
async function schreibeInventur(conn, { vorgangId, ortId, wirksam, e, inventur, artikel, user, vonName }) {
  const [ins] = await conn.query(
    `INSERT INTO lager_inventur (vorgang_id, lager_ort_id, wirksam_am, gezaehlt_von, notiz, positionen, differenzen, von_id, von_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [vorgangId, ortId, wirksam, text(e.gezaehltVon, 120), text(e.notiz, 500), inventur.length, inventur.filter((z) => z.differenz).length, user.id || null, vonName]);
  const id = ins.insertId;
  if (inventur.length) {
    await conn.query(
      `INSERT INTO lager_inventur_zeile (inventur_id, artikel_id, artikel_nr, zustand, soll, gezaehlt, differenz, reserviert, mindest, grund) VALUES ?`,
      [inventur.map((z) => [id, z.artikelId, z.artikelNr, z.zustand, z.soll, z.gezaehlt, z.differenz, z.reserviert, z.mindest, z.grund])]);
  }
  const ref = `zaehlung-${ortId}`;
  const faellig = RR.plusTage(RR.tag(wirksam), 7);
  for (const z of I.reservierungenAus(e.gezaehlt, artikel)) {
    if (z.reserviert > 0) {
      await conn.query(
        `INSERT INTO lager_reservierung (artikel_id, artikel_nr, lager_ort_id, menge, faellig_am, quelle, quelle_ref, notiz, status, von_name)
         VALUES (?, ?, ?, ?, ?, 'hand', ?, 'aus der Zählung', 'offen', ?)
         ON DUPLICATE KEY UPDATE menge = VALUES(menge), faellig_am = VALUES(faellig_am), lager_ort_id = VALUES(lager_ort_id),
           status = 'offen', status_grund = NULL, von_name = VALUES(von_name)`,
        [z.artikelId, z.artikelNr, ortId, z.reserviert, faellig, ref, vonName]);
    } else {
      await conn.query(
        "UPDATE lager_reservierung SET status = 'aufgehoben', status_grund = 'Zählung: nichts mehr reserviert' WHERE quelle = 'hand' AND quelle_ref = ? AND artikel_id = ? AND status = 'offen'",
        [ref, z.artikelId]);
    }
  }
  return id;
}

/** Inventuren eines Orts (oder aller), neueste zuerst, mit Summe „nachliefern“. */
async function inventuren({ ortId, limit = 50 } = {}) {
  const wo = ortId && /^\d+$/.test(String(ortId)) ? 'WHERE i.lager_ort_id = ?' : '';
  const [rows] = await getPool().query(
    `SELECT i.id, i.lager_ort_id, o.name AS ort_name, i.wirksam_am, i.gezaehlt_von, i.von_name, i.notiz, i.positionen, i.differenzen,
            COALESCE(SUM(CASE WHEN z.mindest IS NULL THEN 0 ELSE GREATEST(0, z.mindest - (z.gezaehlt - COALESCE(z.reserviert, 0))) END), 0) AS nachliefern
       FROM lager_inventur i JOIN lager_ort o ON o.id = i.lager_ort_id LEFT JOIN lager_inventur_zeile z ON z.inventur_id = i.id
      ${wo} GROUP BY i.id ORDER BY i.wirksam_am DESC, i.id DESC LIMIT ?`,
    [...(wo ? [Number(ortId)] : []), Math.min(Math.max(Number(limit) || 50, 1), 200)]);
  return rows.map((r) => ({ ...r, nachliefern: Number(r.nachliefern) }));
}

/** Eine Inventur mit Zeilen. */
async function inventurMitZeilen(id) {
  const [[kopf]] = await getPool().query(
    `SELECT i.*, o.name AS ort_name FROM lager_inventur i JOIN lager_ort o ON o.id = i.lager_ort_id WHERE i.id = ?`, [Number(id)]);
  if (!kopf) return null;
  const [zeilen] = await getPool().query(
    `SELECT z.artikel_id, z.artikel_nr, a.bezeichnung, a.typ, a.gasart, z.zustand, z.soll, z.gezaehlt, z.differenz, z.reserviert, z.mindest, z.grund
       FROM lager_inventur_zeile z LEFT JOIN gas_artikel a ON a.id = z.artikel_id WHERE z.inventur_id = ? ORDER BY z.artikel_nr, z.zustand`, [kopf.id]);
  const zahl = (v) => (v == null ? null : Number(v));
  return {
    kopf,
    zeilen: zeilen.map((z) => {
      const x = { ...z, soll: zahl(z.soll), gezaehlt: zahl(z.gezaehlt), differenz: zahl(z.differenz), reserviert: zahl(z.reserviert), mindest: zahl(z.mindest) };
      return { ...x, nachliefern: I.nachliefern(x.mindest, x.gezaehlt, x.reserviert) };
    }),
  };
}

/** „davon reserviert“ der letzten Zählung je Artikel an einem Ort (offen). */
async function zaehlReservierungen(ortId) {
  const [rows] = await getPool().query(
    "SELECT artikel_id, menge FROM lager_reservierung WHERE quelle = 'hand' AND quelle_ref = ? AND status = 'offen'", [`zaehlung-${Number(ortId)}`]);
  return new Map(rows.map((r) => [Number(r.artikel_id), Number(r.menge)]));
}

/** Eigene Einkaufspreise (artikel_ek_preis) je Artikel-ID. */
async function eigeneEkPreise(conn, artikelIds) {
  if (!artikelIds.length) return new Map();
  const [rows] = await conn.query(
    "SELECT id, artikel_id, preis_cent, basis, DATE_FORMAT(gueltig_ab,'%Y-%m-%d') AS gueltig_ab FROM artikel_ek_preis WHERE artikel_id IN (?)", [artikelIds]);
  const m = new Map();
  for (const r of rows) {
    const k = Number(r.artikel_id);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

/** Einkaufspreise je Preisgruppe (nur lesen), für den Einstand. */
async function ekPreise(conn) {
  const [rows] = await conn.query("SELECT ek_gruppe, DATE_FORMAT(gueltig_ab,'%Y-%m-%d') AS gueltig_ab, preis_netto, preisbasis FROM gas_ek_preis");
  return rows;
}

const wirksamTag = (d) => {
  if (typeof d === 'string') return d.slice(0, 10);
  const t = new Date(d);
  const zwei = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${zwei(t.getMonth() + 1)}-${zwei(t.getDate())}`;
};

/**
 * Buchung rechnen und (ohne vorschau) schreiben.
 * eingabe: { art, lagerOrtId | vonOrtId+nachOrtId, datum?, positionen | gezaehlt, Kopf: lieferant, lieferschein, kunde, beleg, anlass, gezaehltVon }
 * @returns { vorgangId, zeilen, danach, gezaehlt? }
 */
async function buche(eingabe, user = {}, { vorschau = false, jetzt = new Date(), mindest = new Map() } = {}) {
  const e = eingabe || {};
  if (!R.ARTEN_HAND[e.art]) throw new R.WawiFehler('Buchungsart unbekannt');
  const kopf = kopfSpalten(e);
  const wirksam = wirksamAm(e.datum, jetzt);
  const ortIds = (e.art === 'umlagerung' ? [e.vonOrtId, e.nachOrtId] : [e.lagerOrtId]).map(Number).filter(Number.isInteger);

  const conn = vorschau ? getPool() : await getPool().getConnection();
  try {
    if (!vorschau) await conn.beginTransaction();
    // Beteiligte Orte sperren (Vorschau: nur lesen)
    const [ortZeilen] = ortIds.length
      ? await conn.query(`SELECT ${ORT_SPALTEN} FROM lager_ort WHERE id IN (?)${vorschau ? '' : ' FOR UPDATE'}`, [ortIds])
      : [[]];
    const [fuellen] = await conn.query("SELECT id FROM lager_ort WHERE schluessel = 'beim-fuellen' AND aktiv = 1");
    const fuellenOrtId = fuellen[0]?.id ?? null;
    const orteKarte = Object.fromEntries(ortZeilen.map((o) => [o.id, o]));
    const artikel = await artikelKarte(conn);

    let zeilen; let gezaehlt; let inventur = null;
    if (e.art === 'inventur') {
      const ort = orteKarte[Number(e.lagerOrtId)];
      const soll = R.sollKarte(await summen(conn, ort ? [ort.id] : []));
      ({ zeilen, gezaehlt } = R.inventurZeilen({ ort, gezaehlt: e.gezaehlt }, artikel, soll));
      // PR 7: Kopf und Zeilen der Inventur (mit Mindest und reserviert zum Zeitpunkt der Zählung)
      inventur = I.inventurZeilenKopf(gezaehlt, e.gezaehlt, artikel, mindest);
    } else {
      zeilen = R.zeilenAusBuchung(e, artikel, orteKarte, { fuellenOrtId });
    }
    const betroffen = [...new Set(zeilen.map((z) => z.lagerOrtId))];
    const vorher = R.sollKarte(await summen(conn, betroffen));
    const ortName = (id) => orteKarte[id]?.name || (id === fuellenOrtId ? 'Beim Füllen' : String(id));
    const danach = R.bestandDanach(zeilen, vorher).map((d) => ({ ...d, lagerOrt: ortName(d.lagerOrtId), bezeichnung: artikel[d.artikelNr]?.bezeichnung || '' }));
    const ergebnis = { zeilen: zeilen.map((z) => ({ ...z, lagerOrt: ortName(z.lagerOrtId) })), danach, gezaehlt: gezaehlt || null, inventur };
    if (vorschau) return ergebnis;

    const vorgangId = crypto.randomUUID();
    const vonName = user.fullName || user.username || null;
    // Einstand (PR 6): an den Abgangszeilen von Eigenverbrauch und Schwund, wenn ein Einkaufspreis bekannt ist
    const mitEinstand = e.art === 'eigenverbrauch' || e.art === 'schwund';
    const preise = mitEinstand ? await ekPreise(conn) : [];
    // PR 8: eigener Einkaufspreis je Artikel geht vor der Preisgruppe
    const eigene = mitEinstand ? await eigeneEkPreise(conn, [...new Set(zeilen.map((z) => z.artikelId))]) : new Map();
    const tag = wirksamTag(wirksam);
    const einstand = (z) => (mitEinstand && z.menge < 0 && z.zustand !== 'leer'
      ? A.einstand(artikel[z.artikelNr], -z.menge, { eigene: eigene.get(Number(z.artikelId)) || [], gruppen: preise }, tag) : null);
    const invGrund = new Map((inventur || []).filter((z) => z.grund).map((z) => [`${z.artikelNr}|${z.zustand}`, z.grund]));
    const grund = (z) => {
      if (e.art === 'schwund') return `${z.defekt ? 'Defekt' : 'Schwund'}: ${kopf.grund}`;
      const g = invGrund.get(`${z.artikelNr}|${z.zustand}`);
      return g ? [kopf.grund, g].filter(Boolean).join(' · ').slice(0, 200) : kopf.grund;
    };
    if (zeilen.length) {
      await conn.query(
        `INSERT INTO lager_bewegung (vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge,
           kunde_nr, quelle, quelle_ref, bereich, zweck, grund, einstand_cent, von_id, von_name) VALUES ?`,
        [zeilen.map((z) => [vorgangId, wirksam, R.ARTEN_HAND[e.art].journalArt || e.art, z.artikelId, z.artikelNr, z.lagerOrtId, z.zustand, z.menge,
          kopf.kunde_nr, kopf.quelle, kopf.quelle_ref, kopf.bereich || null, kopf.zweck || null, grund(z), einstand(z), user.id || null, vonName])]);
    }
    if (e.art === 'inventur') {
      await schreibeInventur(conn, { vorgangId, ortId: Number(e.lagerOrtId), wirksam, e, inventur, artikel, user, vonName });
      await conn.query('UPDATE lager_ort SET gezaehlt_am = ?, gezaehlt_von = ? WHERE id = ?', [wirksam, vonName, Number(e.lagerOrtId)]);
    }
    await conn.commit();
    console.log('[WaWi] gebucht:', e.art, zeilen.length, 'Zeilen, Vorgang', vorgangId, 'von', user.username || vonName);
    return { vorgangId, ...ergebnis };
  } catch (err) {
    if (!vorschau) await conn.rollback().catch(() => {});
    throw err;
  } finally {
    if (!vorschau) conn.release();
  }
}

/**
 * Journal mit Filtern. filter: { von, bis (JJJJ-MM-TT), artikel, ortId, quelle ('auto'|'hand'|''), art, limit, offset }
 */
async function journal(filter = {}, { maxLimit = 500 } = {}) {
  const wo = [];
  const werte = [];
  const datum = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  if (datum(filter.von)) { wo.push('b.wirksam_am >= ?'); werte.push(`${datum(filter.von)} 00:00:00`); }
  if (datum(filter.bis)) { wo.push('b.wirksam_am < DATE_ADD(?, INTERVAL 1 DAY)'); werte.push(datum(filter.bis)); }
  if (filter.artikel) { wo.push('b.artikel_nr = ?'); werte.push(String(filter.artikel).slice(0, 16)); }
  if (filter.ortId && /^\d+$/.test(String(filter.ortId))) { wo.push('b.lager_ort_id = ?'); werte.push(Number(filter.ortId)); }
  if (filter.quelle === 'hand') wo.push("b.quelle IN ('hand','inventur')");
  else if (filter.quelle === 'auto') wo.push("b.quelle IN ('beleg','tour')");
  if (filter.art && /^[a-z]+$/.test(filter.art)) { wo.push('b.art = ?'); werte.push(filter.art); }
  if (filter.bereich && R.BEREICHE[filter.bereich]) { wo.push('b.bereich = ?'); werte.push(filter.bereich); }
  const limit = Math.min(Math.max(Number(filter.limit) || 100, 1), maxLimit);
  const offset = Math.max(Number(filter.offset) || 0, 0);
  const where = wo.length ? `WHERE ${wo.join(' AND ')}` : '';
  const [rows] = await getPool().query(
    `SELECT b.id, b.vorgang_id, b.gebucht_am, b.wirksam_am, b.art, b.artikel_nr, a.bezeichnung, a.typ, a.gasart, b.zustand, b.menge,
            b.lager_ort_id, o.name AS lager_ort_name, b.quelle, b.quelle_ref, b.kunde_nr, b.grund, b.von_name,
            b.bereich, b.zweck, b.einstand_cent
       FROM lager_bewegung b LEFT JOIN gas_artikel a ON a.id = b.artikel_id LEFT JOIN lager_ort o ON o.id = b.lager_ort_id
      ${where} ORDER BY b.id DESC LIMIT ? OFFSET ?`, [...werte, limit + 1, offset]);
  return { zeilen: rows.slice(0, limit).map((r) => ({ ...r, menge: Number(r.menge) })), mehr: rows.length > limit };
}

/**
 * „Oft entnommen von <Bereich>“ (PR 6): Artikel, die der Bereich in den letzten 180 Tagen am häufigsten
 * als Eigenverbrauch entnommen hat, nach Zahl der Entnahmen.
 */
async function oftEntnommen(bereich, limit = 8) {
  if (!R.BEREICHE[bereich]) throw new R.WawiFehler('Bereich unbekannt');
  const [rows] = await getPool().query(
    `SELECT b.artikel_nr, COUNT(DISTINCT b.vorgang_id) AS entnahmen
       FROM lager_bewegung b
      WHERE b.art = 'eigenverbrauch' AND b.bereich = ? AND b.menge < 0 AND b.wirksam_am >= NOW() - INTERVAL 180 DAY
      GROUP BY b.artikel_nr ORDER BY entnahmen DESC, b.artikel_nr LIMIT ?`, [bereich, limit]);
  return rows.map((r) => ({ artikel_nr: r.artikel_nr, entnahmen: Number(r.entnahmen) }));
}

module.exports = {
  oftEntnommen, inventuren, inventurMitZeilen, zaehlReservierungen,
  schalter, schalterGespeichert, setzeSchalter, orte, ortNachId, legeOrtAn, aendereOrt,
  artikelMitBestand, artikelKarte, bestand, ortUebersicht, buche, journal, wirksamAm, ausGeschaltet, geraete, fahrzeugTexte,
};
