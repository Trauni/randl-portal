/**
 * Tourplanung im Büro (#518): Datenzugriff MariaDB. Die Fachregeln stehen in fahrerPlanung.js und im Router.
 * Jede Änderung zählt fahrer_tour.version hoch, damit das Tablet neu lädt.
 */
const crypto = require('node:crypto');
const { getPool } = require('../db');
const { FahrerFehler } = require('./fahrerKrypto');
const { gibNichtGelieferteFrei, setzeGeraet } = require('./fahrerTouren');
const { vermerkeAus } = require('./fahrerPlanung');
const { stornoZu, gueltigerTausch } = require('./fahrerTausche');

const TOUR = `t.id, DATE_FORMAT(t.datum, '%Y-%m-%d') AS datum, t.bezeichnung, t.employee_id, t.fahrzeug, t.ladebasis_id, t.status,
  t.version, t.geraet_id, t.gestartet_am, t.beendet_am, t.beendet_durch, t.buero_check_am, t.buero_check_von, e.full_name AS fahrer_name, l.name AS ladebasis_name,
  g.kennung AS geraet_kennung, g.zuletzt_gesehen AS geraet_gesehen, t.uebergeben_am, v.kennung AS uebergeben_von_kennung, v.zuletzt_gesehen AS uebergeben_von_gesehen,
  (SELECT COUNT(*) FROM fahrer_stopp s WHERE s.tour_id = t.id) AS stopps,
  (SELECT COUNT(*) FROM fahrer_beleg b WHERE b.tour_id = t.id) AS belege,
  (SELECT COUNT(*) FROM fahrer_ereignis ev WHERE ev.tour_id = t.id AND ev.typ = 'stopp.tausch' AND ev.status = 'ok') AS tausche`;
const TOUR_VON = `fahrer_tour t LEFT JOIN employees e ON e.id = t.employee_id LEFT JOIN fahrer_ladebasis l ON l.id = t.ladebasis_id
  LEFT JOIN fahrer_geraet g ON g.id = t.geraet_id LEFT JOIN fahrer_geraet v ON v.id = t.uebergeben_von`;

/** Aktive Mitarbeiter für die Fahrer-Auswahl. */
async function fahrer() {
  const [rows] = await getPool().execute('SELECT id, full_name FROM employees WHERE active = 1 ORDER BY full_name');
  return rows.map((r) => ({ id: r.id, name: r.full_name }));
}

async function touren({ von, bis } = {}) {
  const [rows] = await getPool().execute(
    `SELECT ${TOUR} FROM ${TOUR_VON} WHERE t.datum BETWEEN ? AND ? ORDER BY t.datum, t.id`,
    [von, bis]
  );
  return rows;
}

async function tourNachId(id) {
  const [rows] = await getPool().execute(`SELECT ${TOUR} FROM ${TOUR_VON} WHERE t.id = ?`, [id]);
  return rows[0] || null;
}

async function stopps(tourId) {
  const [rows] = await getPool().execute(
    `SELECT s.id, s.reihenfolge, s.auftrag_ref, s.bestell_id, s.kunde_nr, s.kunde_name, s.kunde_adresse, s.hinweise, s.lieferzeit, s.status,
            (SELECT COUNT(*) FROM fahrer_beleg b WHERE b.stopp_id = s.id) AS belege,
            (SELECT COUNT(*) FROM fahrer_ereignis ev WHERE ev.tour_id = s.tour_id AND ev.stopp_id = s.id AND ${gueltigerTausch('ev')}) AS tausche,
            (SELECT ev.typ FROM fahrer_ereignis ev WHERE ev.tour_id = s.tour_id AND ev.stopp_id = s.id AND ev.status = 'ok'
               AND ev.typ IN ('stopp.schon_erledigt', 'stopp.nicht_angetroffen') ORDER BY ev.id DESC LIMIT 1) AS gemeldet,
            IF(s.status = 'offen', (SELECT MAX(a.tour_id) FROM fahrer_stopp a JOIN fahrer_tour t ON t.id = a.tour_id
               WHERE a.bestell_id = s.bestell_id AND a.id <> s.id AND a.status = 'beliefert' AND t.status <> 'storniert'), NULL) AS geliefert_tour
       FROM fahrer_stopp s WHERE s.tour_id = ? ORDER BY s.reihenfolge, s.id`, [tourId]);
  if (!rows.length) return [];
  const [pos] = await getPool().query(
    'SELECT stopp_id, artikel_nr, soll_menge, soll_leergut FROM fahrer_stopp_position WHERE stopp_id IN (?) ORDER BY id', [rows.map((r) => r.id)]);
  // Nur getauscht (#734): erledigt ohne Beleg. Hat der Fahrer „schon erledigt“ gemeldet (#544), fehlt trotz Tausch noch ein Beleg
  const nurTausch = (r) => r.status === 'beliefert' && !Number(r.belege) && Number(r.tausche) > 0 && r.gemeldet !== 'stopp.schon_erledigt';
  return rows.map((r) => ({ ...r, nurTausch: nurTausch(r), positionen: pos.filter((p) => p.stopp_id === r.id).map((p) => ({ artikelNr: p.artikel_nr, soll: Number(p.soll_menge), leergut: p.soll_leergut == null ? null : Number(p.soll_leergut) })) }));
}

async function legeAn({ datum, bezeichnung, employeeId, fahrzeug, ladebasisId, erstelltVon }) {
  const [r] = await getPool().execute(
    'INSERT INTO fahrer_tour (datum, bezeichnung, employee_id, fahrzeug, ladebasis_id, erstellt_von) VALUES (?, ?, ?, ?, ?, ?)',
    [datum, bezeichnung, employeeId, fahrzeug, ladebasisId, erstelltVon]);
  return tourNachId(r.insertId);
}

/** Kopfdaten ändern, nur im Entwurf. false = Tour gibt es nicht oder ist nicht mehr im Entwurf. */
async function aendereKopf(id, { datum, bezeichnung, employeeId, fahrzeug, ladebasisId }) {
  const [r] = await getPool().execute(
    "UPDATE fahrer_tour SET datum = ?, bezeichnung = ?, employee_id = ?, fahrzeug = ?, ladebasis_id = ?, version = version + 1 WHERE id = ? AND status = 'entwurf'",
    [datum, bezeichnung, employeeId, fahrzeug, ladebasisId, id]);
  return r.affectedRows > 0;
}

/**
 * Fahrzeug nach dem Start nachtragen (#727), nur wenn noch keins eingetragen ist. Der Eintrag im Protokoll gehört zur selben
 * Transaktion. false = inzwischen eingetragen oder Status passt nicht mehr. Der Abgleich der Warenwirtschaft merkt die Änderung selbst.
 */
async function trageFahrzeugNach({ tourId, fahrzeug, jetzt, von = null, grund = null }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      `UPDATE fahrer_tour SET fahrzeug = ?, version = version + 1
        WHERE id = ? AND status IN ('unterwegs', 'beendet') AND (fahrzeug IS NULL OR TRIM(fahrzeug) = '')`, [fahrzeug, tourId]);
    if (!r.affectedRows) { await conn.rollback(); return false; }
    await schreibeProtokoll(conn, tourId, { aktion: 'fahrzeug_nachgetragen', von, am: jetzt, grund });
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Geräte, auf die eine Tour umgesetzt werden kann (#544): gekoppelt, nicht gesperrt, kein Lager-Gerät. */
async function tourGeraete() {
  const [rows] = await getPool().execute(
    `SELECT g.id, g.kennung, g.rolle, g.bezeichnung, g.employee_id, g.zuletzt_gesehen FROM fahrer_geraet g
      WHERE g.public_key IS NOT NULL AND g.gesperrt_am IS NULL AND g.rolle <> 'lager' ORDER BY g.rolle, g.kennung`);
  return rows;
}

/**
 * Bestell-IDs, die schon in einer aktiven Tour stecken. Dazu gelieferte ohne eigene Sperre (#544): Kam der Beleg erst nach,
 * als die Bestellung schon neu eingeplant war, bleibt sie belegt, auch wenn der neue Stopp entfernt oder storniert wird.
 * Wird die Tour der Lieferung selbst storniert, ist sie wie bisher frei.
 */
async function belegteBestellungen() {
  const [rows] = await getPool().execute(
    "SELECT COALESCE(s.bestell_sperre, s.bestell_id) AS bestell_sperre FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id WHERE s.bestell_sperre IS NOT NULL OR (s.status = 'beliefert' AND s.bestell_id IS NOT NULL AND t.status <> 'storniert')");
  return new Set(rows.map((r) => r.bestell_sperre));
}

/** Touren zu belegten Bestellungen: Map(Bestell-ID → { id, bezeichnung, datum }). Der Stopp mit der Sperre steht hinten und gewinnt. */
async function tourenZuBestellungen() {
  const [rows] = await getPool().execute(
    `SELECT COALESCE(s.bestell_sperre, s.bestell_id) AS bestell_sperre, t.id, t.bezeichnung, DATE_FORMAT(t.datum, '%Y-%m-%d') AS datum
       FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id
      WHERE s.bestell_sperre IS NOT NULL OR (s.status = 'beliefert' AND s.bestell_id IS NOT NULL AND t.status <> 'storniert')
      ORDER BY s.bestell_sperre IS NOT NULL, s.id`);
  return new Map(rows.map((r) => [String(r.bestell_sperre), { id: r.id, bezeichnung: r.bezeichnung, datum: r.datum }]));
}

/** Vermerke von Hand und Bestellungen mit Beleg vom PC (#724): Map(Bestell-ID → { vermerk, von, am, beleg? }). */
async function bestellVermerke() {
  const [rows] = await getPool().execute('SELECT bestell_id, vermerk, von, am FROM fahrer_bestell_vermerk');
  const [belege] = await getPool().execute('SELECT bestell_id, ls_nummer, verkaeufer, erstellt_am FROM fahrer_beleg WHERE bestell_id IS NOT NULL AND storniert_am IS NULL');
  return vermerkeAus(rows, belege);
}

/** eintraege: [{ id, vermerk }], vermerk null entfernt den Vermerk (es gilt wieder der Automatismus). Alles oder nichts. */
async function setzeBestellVermerke(eintraege, { von, jetzt }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    for (const e of eintraege) {
      if (e.vermerk) {
        await conn.execute(
          `INSERT INTO fahrer_bestell_vermerk (bestell_id, vermerk, von, am) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE vermerk = VALUES(vermerk), von = VALUES(von), am = VALUES(am)`, [e.id, e.vermerk, von, jetzt]);
      } else await conn.execute('DELETE FROM fahrer_bestell_vermerk WHERE bestell_id = ?', [e.id]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function unbekannteArtikel(nummern) {
  if (!nummern.length) return [];
  const [rows] = await getPool().query('SELECT artikel_nr FROM gas_artikel WHERE artikel_nr IN (?)', [nummern]);
  const da = new Set(rows.map((r) => r.artikel_nr));
  return nummern.filter((n) => !da.has(n));
}

/**
 * Artikel für die Ladeliste (#607): ADR-Angaben, Füllmenge und Pfandbezug, dazu die Pfandartikel selbst (für die Bezeichnung).
 * Liefert { [artikel_nr]: Zeile }.
 */
async function artikelFuerLadeliste(nummern) {
  const nr = [...new Set(nummern.filter(Boolean))];
  if (!nr.length) return {};
  // fuellgewicht_kg, leergewicht_kg: netto und brutto kg im A4-Ausdruck (#686)
  const SPALTEN = 'artikel_nr, bezeichnung, typ, gasart, ggvs_faktor, befoerderungskategorie, fuellmenge, fuellmenge_einheit, pfand_artikel_nr, kaufflasche_artikel_nr, fuellgewicht_kg, leergewicht_kg';
  const [rows] = await getPool().query(`SELECT ${SPALTEN} FROM gas_artikel WHERE artikel_nr IN (?)`, [nr]);
  const karte = Object.fromEntries(rows.map((r) => [r.artikel_nr, r]));
  // Pfand- und Nutzungsflaschen dazu: Leergut und Leergewicht der Füllung (utils/leergewicht.js)
  const pfand = [...new Set(rows.flatMap((r) => [r.pfand_artikel_nr, r.kaufflasche_artikel_nr]).filter((n) => n && !karte[n]))];
  if (pfand.length) {
    const [pf] = await getPool().query(`SELECT ${SPALTEN} FROM gas_artikel WHERE artikel_nr IN (?)`, [pfand]);
    for (const r of pf) karte[r.artikel_nr] = r;
  }
  return karte;
}

/**
 * Büro-Check (#639): Fahrzeug abgeladen, Tour erledigt. Nur an einer beendeten Tour und nur einmal;
 * zuruecknehmen löscht den Vermerk wieder. Liefert false, wenn die Tour inzwischen anders steht.
 */
async function setzeBueroCheck(tourId, { von, jetzt }) {
  const [r] = await getPool().execute(
    "UPDATE fahrer_tour SET buero_check_am = ?, buero_check_von = ? WHERE id = ? AND status = 'beendet' AND buero_check_am IS NULL",
    [jetzt, von, tourId]);
  return r.affectedRows > 0;
}
/** Belege der Tour, die schon als Lieferschein in Lexware stehen (#644): dann bleibt der Büro-Check. */
async function lexwareBelege(tourId) {
  const [[r]] = await getPool().execute('SELECT COUNT(*) AS n FROM fahrer_beleg WHERE tour_id = ? AND lexware_id IS NOT NULL', [tourId]);
  return Number(r.n) || 0;
}
async function loescheBueroCheck(tourId) {
  const [r] = await getPool().execute(
    'UPDATE fahrer_tour SET buero_check_am = NULL, buero_check_von = NULL WHERE id = ? AND buero_check_am IS NOT NULL', [tourId]);
  return r.affectedRows > 0;
}

/** Gebuchte Zuladungen einer Tour (#639), älteste zuerst. Abgelehnte Ereignisse zählen nicht. */
async function zuladungen(tourId) {
  const [rows] = await getPool().execute(
    `SELECT ev.uuid, ev.geraet_zeit, ev.markierung, ev.payload, g.kennung AS geraet_kennung
       FROM fahrer_ereignis ev LEFT JOIN fahrer_geraet g ON g.id = ev.geraet_id
      WHERE ev.tour_id = ? AND ev.typ = 'tour.zugeladen' AND ev.status = 'ok'
      ORDER BY ev.geraet_zeit, ev.id`, [tourId]);
  return rows;
}

/** Getauschte Defekte einer Tour (#734), älteste zuerst. Stornierte (#737) sind dabei, mit den Nutzdaten des Stornos. */
async function tausche(tourId) {
  const [rows] = await getPool().execute(
    `SELECT ev.uuid, ev.stopp_id, ev.geraet_zeit, ev.markierung, ev.payload, g.kennung AS geraet_kennung,
            (SELECT MAX(st.payload) FROM fahrer_ereignis st WHERE ${stornoZu('ev')}) AS storno
       FROM fahrer_ereignis ev LEFT JOIN fahrer_geraet g ON g.id = ev.geraet_id
      WHERE ev.tour_id = ? AND ev.typ = 'stopp.tausch' AND ev.status = 'ok'
      ORDER BY ev.geraet_zeit, ev.id`, [tourId]);
  return rows;
}

/**
 * Tausch im Büro stornieren (#737): eigenes Ereignis vom Büro-Gerät und Eintrag im Protokoll der Tour, alles in einer Transaktion
 * mit gesperrter Tourzeile. Hatte der Stopp nur diesen Tausch, ist er wieder offen (oder „nicht ausgeliefert“, falls so gemeldet);
 * nach dem Tourende wird damit auch seine Bestellung wieder frei. false = kein solcher Tausch oder inzwischen schon storniert.
 * Den Bestand gleicht die Warenwirtschaft beim nächsten Lauf von selbst aus (wawiAbgleich.js).
 * Sendet das Tablet im selben Moment ein Ereignis zur Tour, bricht die Datenbank einen von beiden ab: dann noch einmal.
 */
async function storniereTausch(tourId, tauschId, angaben) {
  for (let versuch = 1; ; versuch += 1) {
    try { return await storniereTauschEinmal(tourId, tauschId, angaben); } catch (err) { if (err.errno !== 1213 || versuch >= 4) throw err; }
  }
}

async function storniereTauschEinmal(tourId, tauschId, { am, von = null, grund }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[t]] = await conn.execute('SELECT status FROM fahrer_tour WHERE id = ? FOR UPDATE', [tourId]);
    const [[x]] = await conn.execute(
      `SELECT s.id AS stopp_id, s.kunde_name FROM fahrer_ereignis ev LEFT JOIN fahrer_stopp s ON s.id = ev.stopp_id AND s.tour_id = ev.tour_id
        WHERE ev.uuid = ? AND ev.tour_id = ? AND ${gueltigerTausch('ev')}`, [tauschId, tourId]);
    if (!t || !x) { await conn.rollback(); return false; }
    const [[g]] = await conn.execute("SELECT id, kennung FROM fahrer_geraet WHERE kennung = 'BUERO'");
    if (!g) throw new FahrerFehler(503, 'nicht_eingerichtet', 'Das Büro-Gerät fehlt (Migration #724 nicht eingespielt)');
    const uuid = crypto.randomUUID();
    const payload = { id: uuid, typ: 'tausch.storniert', geraet: g.kennung, zeit: am.toISOString(), tausch_id: tauschId, grund, von };
    await conn.execute(
      `INSERT INTO fahrer_ereignis (uuid, geraet_id, employee_id, typ, lfd, geraet_zeit, tour_id, stopp_id, status, payload, eingegangen_am)
       VALUES (?, ?, NULL, 'tausch.storniert', NULL, ?, ?, ?, 'ok', ?, ?)`, [uuid, g.id, am, tourId, x.stopp_id, JSON.stringify(payload), am]);
    if (x.stopp_id) await oeffneStoppOhneTausch(conn, tourId, x.stopp_id, t.status);
    await conn.execute('UPDATE fahrer_tour SET version = version + 1 WHERE id = ?', [tourId]);
    await schreibeProtokoll(conn, tourId, { aktion: 'tausch_storniert', von, am, grund: [x.kunde_name, grund].filter(Boolean).join(': ').slice(0, 500) });
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Nach dem Storno des letzten Tauschs: Der Stopp war nur deshalb beliefert. Mit Beleg oder „schon erledigt“ (#544) bleibt er es. */
async function oeffneStoppOhneTausch(conn, tourId, stoppId, tourStatus) {
  const [[m]] = await conn.execute(
    `SELECT typ FROM fahrer_ereignis WHERE tour_id = ? AND stopp_id = ? AND status = 'ok' AND typ IN ('stopp.schon_erledigt', 'stopp.nicht_angetroffen')
      ORDER BY id DESC LIMIT 1 LOCK IN SHARE MODE`, [tourId, stoppId]);
  if (m?.typ === 'stopp.schon_erledigt') return;
  const status = m ? 'nicht_angetroffen' : tourStatus === 'storniert' ? 'storniert' : 'offen';
  // Bedingung im UPDATE selbst: Ein Beleg, der im selben Moment eingeht, hält den Stopp beliefert
  await conn.execute(
    `UPDATE fahrer_stopp SET status = ?${['beendet', 'storniert'].includes(tourStatus) ? ', bestell_sperre = NULL' : ''}
      WHERE id = ? AND status = 'beliefert' AND NOT EXISTS (SELECT 1 FROM fahrer_beleg b WHERE b.tour_id = fahrer_stopp.tour_id AND b.stopp_id = fahrer_stopp.id)
        AND NOT EXISTS (SELECT 1 FROM fahrer_ereignis ev WHERE ev.stopp_id = fahrer_stopp.id AND ev.tour_id = fahrer_stopp.tour_id AND ${gueltigerTausch('ev')})`,
    [status, stoppId]);
}

/** Geliefert und Leergut je Artikel aus den Belegen der Tour (#639). Stornierte Belege zählen nicht, Büro-Korrekturen schon (#669). */
async function geliefertJeArtikel(tourId) {
  const [rows] = await getPool().execute(
    `SELECT p.artikel_nr, MAX(p.bezeichnung) AS bezeichnung,
            SUM(COALESCE(p.geliefert_korr, p.geliefert)) AS geliefert, SUM(COALESCE(p.leergut_korr, p.leergut)) AS leergut
       FROM fahrer_beleg b JOIN fahrer_beleg_position p ON p.ls_nummer = b.ls_nummer
      WHERE b.tour_id = ? AND b.storniert_am IS NULL
      GROUP BY p.artikel_nr, CASE WHEN p.artikel_nr IS NULL THEN p.bezeichnung END`, [tourId]);
  return rows.map((r) => ({ artikelNr: r.artikel_nr, bezeichnung: r.bezeichnung, geliefert: Number(r.geliefert) || 0, leergut: Number(r.leergut) || 0 }));
}

/** Eine Transaktion mit gesperrter Tourzeile, nur in den erlaubten Zuständen; fn bekommt die Verbindung und den Status. */
async function inTour(tourId, erlaubt, fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[t]] = await conn.execute('SELECT status FROM fahrer_tour WHERE id = ? FOR UPDATE', [tourId]);
    if (!t) throw new FahrerFehler(404, 'tour_nicht_gefunden', 'Tour nicht gefunden');
    if (!erlaubt.includes(t.status)) throw new FahrerFehler(409, 'tour_gesperrt', `Tour ist „${t.status}“ und nicht mehr änderbar`);
    const ergebnis = await fn(conn, t.status);
    await conn.execute('UPDATE fahrer_tour SET version = version + 1 WHERE id = ?', [tourId]);
    await conn.commit();
    return ergebnis;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const imEntwurf = (tourId, fn) => inTour(tourId, ['entwurf'], fn);

// ── Bestellung nach dem Einplanen geändert (fahrerBestellAbgleich.js) ──

/** Stopp, der eine Bestellung gerade belegt, mit Tour und Positionen; null = in keiner aktiven Tour. */
async function stoppZuBestellung(bestellId) {
  const [[s]] = await getPool().execute(
    `SELECT s.id, s.tour_id, s.bestell_id, s.kunde_name, s.kunde_adresse, s.hinweise, s.lieferzeit, s.status,
            t.status AS tour_status, t.bezeichnung, DATE_FORMAT(t.datum, '%Y-%m-%d') AS datum
       FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id WHERE s.bestell_sperre = ?`, [String(bestellId)]);
  if (!s) return null;
  const x = (await stopps(s.tour_id)).find((y) => y.id === s.id);
  return { ...s, nurTausch: !!x?.nurTausch, positionen: x?.positionen || [] };
}

/** Nummer des gültigen Belegs vom PC (#724) zu einer Bestellung, oder null. */
async function pcBelegZuBestellung(bestellId) {
  const [[b]] = await getPool().execute('SELECT ls_nummer FROM fahrer_beleg WHERE bestell_id = ? AND storniert_am IS NULL LIMIT 1', [String(bestellId)]);
  return b?.ls_nummer || null;
}

/** Tour geplant und Stopp offen: nur dann darf eine geänderte Bestellung den Stopp noch ändern. */
async function amOffenenStopp(tourId, stoppId, fn) {
  return inTour(tourId, ['entwurf', 'freigegeben'], async (conn, status) => {
    const [[s]] = await conn.execute('SELECT status FROM fahrer_stopp WHERE id = ? AND tour_id = ? FOR UPDATE', [stoppId, tourId]);
    if (!s) throw new FahrerFehler(404, 'stopp_nicht_gefunden', 'Stopp gehört nicht zu dieser Tour');
    if (s.status !== 'offen') throw new FahrerFehler(409, 'tour_gesperrt', `Stopp ist „${s.status}“ und nicht mehr änderbar`);
    return fn(conn, status);
  });
}

/** Geänderte Bestellung in den Stopp übernehmen, mit Eintrag im Protokoll der Tour. */
async function uebernimmBestellung(tourId, stoppId, w, protokoll) {
  return amOffenenStopp(tourId, stoppId, async (conn) => {
    await conn.execute('UPDATE fahrer_stopp SET lieferzeit = ?, hinweise = ?, kunde_adresse = ? WHERE id = ?',
      [w.lieferzeit ?? null, w.hinweise ?? null, w.kundeAdresse ?? null, stoppId]);
    await conn.execute('DELETE FROM fahrer_stopp_position WHERE stopp_id = ?', [stoppId]);
    await schreibePositionen(conn, stoppId, w.positionen);
    await schreibeProtokoll(conn, tourId, { aktion: 'bestellung_geaendert', ...protokoll });
  });
}

/**
 * Bestellung storniert: im Entwurf den Stopp entfernen. In der freigegebenen Tour bleibt er als „storniert“ stehen, denn
 * ein Tablet kann sie schon geladen haben; es zeigt ihn nach dem Neuladen als storniert, und ein Beleg dazu ginge nicht verloren.
 */
async function storniereStopp(tourId, stoppId, protokoll) {
  return amOffenenStopp(tourId, stoppId, async (conn, status) => {
    if (status === 'entwurf') await conn.execute('DELETE FROM fahrer_stopp WHERE id = ?', [stoppId]);
    else await conn.execute("UPDATE fahrer_stopp SET status = 'storniert', bestell_sperre = NULL WHERE id = ?", [stoppId]);
    await schreibeProtokoll(conn, tourId, { aktion: 'bestellung_storniert', ...protokoll });
  });
}

async function schreibePositionen(conn, stoppId, positionen) {
  for (const p of positionen) {
    await conn.execute('INSERT INTO fahrer_stopp_position (stopp_id, artikel_nr, soll_menge, soll_leergut) VALUES (?, ?, ?, ?)', [stoppId, p.artikelNr, p.soll, p.leergut ?? null]);
  }
}

/** Stopp mit Positionen ans Ende der Tour hängen. 409 bestellung_belegt, wenn die Bestellung schon in einer aktiven Tour steckt. */
async function fuegeStoppHinzu(tourId, s) {
  return imEntwurf(tourId, async (conn) => {
    // #724: Beleg vom PC und Tour schließen sich aus. Gleiche Sperre wie beim Speichern des Belegs, damit nicht beides zugleich durchgeht.
    if (s.bestellId) {
      await conn.execute("SELECT id FROM fahrer_geraet WHERE kennung = 'BUERO' FOR UPDATE");
      const [[beleg]] = await conn.execute('SELECT ls_nummer FROM fahrer_beleg WHERE bestell_id = ? AND storniert_am IS NULL LIMIT 1 LOCK IN SHARE MODE', [s.bestellId]);
      if (beleg) throw new FahrerFehler(409, 'bestellung_hat_beleg', `Zur Bestellung ${s.auftragRef} gibt es schon den Beleg ${beleg.ls_nummer}`);
    }
    const [[{ naechste }]] = await conn.execute('SELECT COALESCE(MAX(reihenfolge), 0) + 1 AS naechste FROM fahrer_stopp WHERE tour_id = ?', [tourId]);
    let stoppId;
    try {
      const [r] = await conn.execute(
        `INSERT INTO fahrer_stopp (tour_id, reihenfolge, auftrag_ref, bestell_id, bestell_sperre, kunde_nr, kunde_name, kunde_adresse, hinweise, lieferzeit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tourId, naechste, s.auftragRef, s.bestellId, s.bestellId, s.kundeNr, s.kundeName, s.kundeAdresse, s.hinweise, s.lieferzeit]);
      stoppId = r.insertId;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw new FahrerFehler(409, 'bestellung_belegt', `Bestellung ${s.auftragRef} steckt schon in einer Tour`);
      throw err;
    }
    await schreibePositionen(conn, stoppId, s.positionen);
    return stoppId;
  });
}

async function entferneStopp(tourId, stoppId) {
  return imEntwurf(tourId, async (conn) => {
    const [r] = await conn.execute('DELETE FROM fahrer_stopp WHERE id = ? AND tour_id = ?', [stoppId, tourId]);
    if (!r.affectedRows) throw new FahrerFehler(404, 'stopp_nicht_gefunden', 'Stopp gehört nicht zu dieser Tour');
    // Lücken in reihenfolge stören nicht, gelesen wird nach reihenfolge, id.
  });
}

async function aendereStopp(tourId, stoppId, { lieferzeit, hinweise, kundeAdresse }) {
  return imEntwurf(tourId, async (conn) => {
    const [r] = await conn.execute('UPDATE fahrer_stopp SET lieferzeit = ?, hinweise = ?, kunde_adresse = ? WHERE id = ? AND tour_id = ?',
      [lieferzeit, hinweise, kundeAdresse ?? null, stoppId, tourId]);
    if (!r.affectedRows) throw new FahrerFehler(404, 'stopp_nicht_gefunden', 'Stopp gehört nicht zu dieser Tour');
  });
}

/** Neue Reihenfolge: stoppIds muss genau die Stopps der Tour enthalten. */
async function sortiere(tourId, stoppIds) {
  return imEntwurf(tourId, async (conn) => {
    const [rows] = await conn.execute('SELECT id FROM fahrer_stopp WHERE tour_id = ?', [tourId]);
    const vorhanden = rows.map((r) => r.id).sort((a, b) => a - b);
    const neu = [...stoppIds].sort((a, b) => a - b);
    if (vorhanden.length !== neu.length || vorhanden.some((id, i) => id !== neu[i])) {
      throw new FahrerFehler(400, 'ungueltig', 'Die Liste muss genau die Stopps der Tour enthalten');
    }
    for (let i = 0; i < stoppIds.length; i += 1) {
      await conn.execute('UPDATE fahrer_stopp SET reihenfolge = ? WHERE id = ?', [i + 1, stoppIds[i]]);
    }
  });
}

/**
 * Statuswechsel durch das Büro. von = erlaubte Ausgangszustände (Rennen mit dem Tablet: WHERE status IN).
 * stornieren gibt die Bestellungen wieder frei; beenden bucht das Büro-Ende.
 */
async function setzeStatus(tourId, aktion, von, nach, jetzt, protokoll = null) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const zusatz = nach === 'beendet' ? ", beendet_am = ?, beendet_durch = 'buero'" : '';
    // #727: Wird der Kopf gleichzeitig geändert, darf trotzdem keine Tour ohne Fahrzeug oder Ladebasis frei werden
    const bedingung = nach === 'freigegeben' ? " AND TRIM(COALESCE(fahrzeug, '')) <> '' AND ladebasis_id IS NOT NULL" : '';
    const [r] = await conn.execute(
      `UPDATE fahrer_tour SET status = ?, version = version + 1${zusatz} WHERE id = ? AND status IN (${von.map(() => '?').join(', ')})${bedingung}`,
      [nach, ...(nach === 'beendet' ? [jetzt] : []), tourId, ...von]);
    if (!r.affectedRows) { await conn.rollback(); return false; }
    if (nach === 'beendet') await gibNichtGelieferteFrei(conn, tourId);
    if (nach === 'storniert') await conn.execute('UPDATE fahrer_stopp SET bestell_sperre = NULL, status = IF(status = \'offen\', \'storniert\', status) WHERE tour_id = ?', [tourId]);
    // #625: Protokoll in derselben Transaktion – ein Storno ohne Eintrag gibt es nicht
    if (protokoll) await schreibeProtokoll(conn, tourId, { aktion, ...protokoll, am: jetzt });
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const VORLAGE = 'v.id, v.name, v.employee_id, v.fahrzeug, v.ladebasis_id, e.full_name AS fahrer_name, l.name AS ladebasis_name';
const VORLAGE_VON = 'fahrer_tour_vorlage v LEFT JOIN employees e ON e.id = v.employee_id LEFT JOIN fahrer_ladebasis l ON l.id = v.ladebasis_id';

async function vorlagen() {
  const [rows] = await getPool().execute(`SELECT ${VORLAGE} FROM ${VORLAGE_VON} ORDER BY v.name`);
  if (!rows.length) return [];
  const [kunden] = await getPool().query(
    'SELECT id, vorlage_id, kunde_nr, kunde_name, lieferzeit, hinweise FROM fahrer_tour_vorlage_kunde WHERE vorlage_id IN (?) ORDER BY reihenfolge, id', [rows.map((r) => r.id)]);
  return rows.map((r) => ({ ...r, kunden: kunden.filter((k) => k.vorlage_id === r.id) }));
}

async function vorlageNachId(id) {
  return (await vorlagen()).find((v) => v.id === id) || null;
}

async function schreibeKunden(conn, vorlageId, kunden) {
  await conn.execute('DELETE FROM fahrer_tour_vorlage_kunde WHERE vorlage_id = ?', [vorlageId]);
  for (let i = 0; i < kunden.length; i += 1) {
    const k = kunden[i];
    await conn.execute(
      'INSERT INTO fahrer_tour_vorlage_kunde (vorlage_id, reihenfolge, kunde_nr, kunde_name, lieferzeit, hinweise) VALUES (?, ?, ?, ?, ?, ?)',
      [vorlageId, i + 1, k.kundeNr, k.kundeName, k.lieferzeit, k.hinweise]);
  }
}

/** Neu anlegen (id = null) oder ersetzen. 409 name_vergeben bei doppeltem Namen. */
async function speichereVorlage(id, { name, employeeId, fahrzeug, ladebasisId, kunden }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    let vorlageId = id;
    if (id == null) {
      const [r] = await conn.execute('INSERT INTO fahrer_tour_vorlage (name, employee_id, fahrzeug, ladebasis_id) VALUES (?, ?, ?, ?)', [name, employeeId, fahrzeug, ladebasisId]);
      vorlageId = r.insertId;
    } else {
      const [r] = await conn.execute('UPDATE fahrer_tour_vorlage SET name = ?, employee_id = ?, fahrzeug = ?, ladebasis_id = ? WHERE id = ?', [name, employeeId, fahrzeug, ladebasisId, id]);
      if (!r.affectedRows) throw new FahrerFehler(404, 'vorlage_nicht_gefunden', 'Vorlage nicht gefunden');
    }
    await schreibeKunden(conn, vorlageId, kunden);
    await conn.commit();
    return vorlageId;
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') throw new FahrerFehler(409, 'name_vergeben', `Vorlage „${name}“ gibt es schon`);
    throw err;
  } finally {
    conn.release();
  }
}

async function loescheVorlage(id) {
  const [r] = await getPool().execute('DELETE FROM fahrer_tour_vorlage WHERE id = ?', [id]);
  return r.affectedRows > 0;
}

/**
 * Tour löschen (#625): nur ohne Belege und ohne Tausch (#734). Die Bedingung steht im DELETE selbst, damit ein Beleg, der zwischen Prüfung und
 * Löschen eingeht, die Tour nicht verwaist zurücklässt. Liefert false, wenn die Tour (inzwischen) Belege hat.
 */
async function loesche(tourId, protokoll = null) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      'DELETE FROM fahrer_tour WHERE id = ? AND NOT EXISTS (SELECT 1 FROM fahrer_beleg b WHERE b.tour_id = ?)'
      + " AND NOT EXISTS (SELECT 1 FROM fahrer_ereignis ev WHERE ev.tour_id = ? AND ev.typ = 'stopp.tausch' AND ev.status = 'ok')", [tourId, tourId, tourId]);
    if (!r.affectedRows) { await conn.rollback(); return false; }
    if (protokoll) await schreibeProtokoll(conn, tourId, { aktion: 'geloescht', ...protokoll });
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ── Vorgangsprotokoll der Tour (#625) ──
async function schreibeProtokoll(conn, tourId, { aktion, von = null, am, grund = null }) {
  await conn.execute('INSERT INTO fahrer_tour_protokoll (tour_id, aktion, von, am, grund) VALUES (?, ?, ?, ?, ?)', [tourId, aktion, von, am, grund]);
}
async function protokolliere(tourId, eintrag) {
  await schreibeProtokoll(getPool(), tourId, eintrag);
}
async function protokoll(tourId) {
  const [rows] = await getPool().execute('SELECT id, aktion, von, am, grund FROM fahrer_tour_protokoll WHERE tour_id = ? ORDER BY am, id', [tourId]);
  return rows;
}

module.exports = {
  lexwareBelege, protokolliere, protokoll, stoppZuBestellung, pcBelegZuBestellung, uebernimmBestellung, storniereStopp,
  vorlagen, vorlageNachId, speichereVorlage, loescheVorlage,
  fahrer, touren, tourNachId, stopps, legeAn, aendereKopf, belegteBestellungen, tourenZuBestellungen, bestellVermerke, setzeBestellVermerke, unbekannteArtikel, artikelFuerLadeliste, zuladungen, tausche, storniereTausch, geliefertJeArtikel, setzeBueroCheck, loescheBueroCheck,
  tourGeraete, setzeGeraet, trageFahrzeugNach,
  fuegeStoppHinzu, entferneStopp, aendereStopp, sortiere, setzeStatus, loesche,
};
