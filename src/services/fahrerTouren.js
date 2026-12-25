/**
 * Fahrer-App (#542): Datenzugriff für Touren, Stopps und den Ereignis-Eingang (MariaDB).
 * Die Fachregeln stehen in routes/api/fahrer/touren.js; hier wird nur gelesen und gebucht.
 * Zeiten kommen immer als Date aus dem Aufrufer.
 */
const { getPool } = require('../db');
const { FahrerFehler } = require('./fahrerKrypto');
const { gueltigerTausch } = require('./fahrerTausche');

const TOUR_FELDER = `t.id, DATE_FORMAT(t.datum, '%Y-%m-%d') AS datum, t.bezeichnung, t.employee_id, t.fahrzeug, t.status,
  t.version, t.geraet_id, t.beendet_durch, e.full_name AS fahrer_name, g.kennung AS geraet_kennung,
  g.zuletzt_gesehen AS geraet_gesehen, t.uebergeben_am, v.kennung AS uebergeben_von_kennung, v.zuletzt_gesehen AS uebergeben_von_gesehen,
  l.name AS ladebasis_name, l.adresse AS ladebasis_adresse`;
const TOUR_JOIN = `fahrer_tour t LEFT JOIN employees e ON e.id = t.employee_id LEFT JOIN fahrer_geraet g ON g.id = t.geraet_id
  LEFT JOIN fahrer_geraet v ON v.id = t.uebergeben_von LEFT JOIN fahrer_ladebasis l ON l.id = t.ladebasis_id`;

const platzhalter = (n) => Array(n).fill('?').join(', ');

/** Touren eines Fahrers an einem Tag, die ein Gerät laden darf (Konzept Abschnitt 6). */
async function ladbareTouren(employeeId, datum) {
  const [rows] = await getPool().execute(
    `SELECT ${TOUR_FELDER} FROM ${TOUR_JOIN}
      WHERE t.employee_id = ? AND t.datum = ? AND t.status IN ('freigegeben', 'unterwegs')
      ORDER BY t.id`,
    [employeeId, datum]
  );
  return rows;
}

/** SQL: letzte Meldung des Fahrers zum Stopp in der Zeile s, „schon erledigt“ (#544) oder „nicht ausgeliefert“; NULL = keine. */
const letzteMeldung = (s) => `(SELECT ev.typ FROM fahrer_ereignis ev WHERE ev.tour_id = ${s}.tour_id AND ev.stopp_id = ${s}.id AND ev.status = 'ok'
               AND ev.typ IN ('stopp.schon_erledigt', 'stopp.nicht_angetroffen') ORDER BY ev.id DESC LIMIT 1)`;

/** schon_erledigt (#734): 1 = zuletzt „schon erledigt“ gemeldet und noch kein Beleg da. Ein stornierter Beleg war da, er fehlt nicht mehr. */
async function stoppsZuTouren(tourIds) {
  if (!tourIds.length) return [];
  const [rows] = await getPool().execute(
    `SELECT s.id, s.tour_id, s.reihenfolge, s.auftrag_ref, s.kunde_nr, s.kunde_name, s.kunde_adresse, s.hinweise, s.lieferzeit, s.status,
            (COALESCE(${letzteMeldung('s')}, '') = 'stopp.schon_erledigt'
               AND NOT EXISTS (SELECT 1 FROM fahrer_beleg b WHERE b.tour_id = s.tour_id AND b.stopp_id = s.id)) AS schon_erledigt
       FROM fahrer_stopp s WHERE s.tour_id IN (${platzhalter(tourIds.length)}) ORDER BY s.tour_id, s.reihenfolge, s.id`,
    tourIds
  );
  return rows;
}

async function positionenZuStopps(stoppIds) {
  if (!stoppIds.length) return [];
  const [rows] = await getPool().execute(
    `SELECT id, stopp_id, artikel_nr, soll_menge, soll_leergut FROM fahrer_stopp_position
      WHERE stopp_id IN (${platzhalter(stoppIds.length)}) ORDER BY stopp_id, id`,
    stoppIds
  );
  return rows;
}

/**
 * Was zu den Touren schon gebucht ist (#544), damit ein Gerät nach der Übernahme den Fahrzeugbestand richtig rechnet:
 * Belege samt Positionen, Zuladungen und Tausche (#734), von allen Geräten. Büro-Korrekturen (#669) gelten, Storniertes fehlt.
 * → { belege: [{ ls_nummer, tour_id, stopp_id, kennung, positionen }], zuladungen: [{ uuid, tour_id, payload }],
 *     tausche: [{ uuid, tour_id, stopp_id, geraet_zeit, geraet_kennung, payload }] }
 */
async function gebuchtZuTouren(tourIds) {
  if (!tourIds.length) return { belege: [], zuladungen: [], tausche: [] };
  const [belege] = await getPool().query(
    `SELECT b.ls_nummer, b.tour_id, b.stopp_id, g.kennung FROM fahrer_beleg b LEFT JOIN fahrer_geraet g ON g.id = b.geraet_id
      WHERE b.tour_id IN (?) AND b.storniert_am IS NULL ORDER BY b.erstellt_am, b.ls_nummer`, [tourIds]);
  const [positionen] = belege.length ? await getPool().query(
    `SELECT ls_nummer, artikel_nr, bezeichnung, COALESCE(geliefert_korr, geliefert) AS geliefert, COALESCE(leergut_korr, leergut) AS leergut
       FROM fahrer_beleg_position WHERE ls_nummer IN (?) ORDER BY id`, [belege.map((b) => b.ls_nummer)]) : [[]];
  const [zuladungen] = await getPool().query(
    "SELECT uuid, tour_id, payload FROM fahrer_ereignis WHERE tour_id IN (?) AND typ = 'tour.zugeladen' AND status = 'ok' ORDER BY id", [tourIds]);
  const [tausche] = await getPool().query(
    `SELECT ev.uuid, ev.tour_id, ev.stopp_id, ev.geraet_zeit, g.kennung AS geraet_kennung, ev.payload
       FROM fahrer_ereignis ev LEFT JOIN fahrer_geraet g ON g.id = ev.geraet_id
      WHERE ev.tour_id IN (?) AND ${gueltigerTausch('ev')} ORDER BY ev.id`, [tourIds]);
  return { belege: belege.map((b) => ({ ...b, positionen: positionen.filter((p) => p.ls_nummer === b.ls_nummer) })), zuladungen, tausche };
}

/**
 * Laufende Tour auf ein anderes Gerät umsetzen (#544): durch den Fahrer auf dem Notfall-Handy oder durch das Büro.
 * Greift nur, wenn die Tour noch auf dem erwarteten Gerät läuft; false = inzwischen beendet, storniert oder schon umgesetzt.
 * Der Eintrag im Protokoll gehört zur selben Transaktion.
 */
async function setzeGeraet({ tourId, vonGeraetId, nachGeraetId, jetzt, von = null, grund = null }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.execute(
      `UPDATE fahrer_tour SET uebergeben_von = ?, uebergeben_am = ?, geraet_id = ?, version = version + 1
        WHERE id = ? AND status = 'unterwegs' AND geraet_id <=> ?`,
      [vonGeraetId, jetzt, nachGeraetId, tourId, vonGeraetId]);
    if (!r.affectedRows) { await conn.rollback(); return false; }
    await conn.execute("INSERT INTO fahrer_tour_protokoll (tour_id, aktion, von, am, grund, geraet_id) VALUES (?, 'uebergabe', ?, ?, ?, ?)", [tourId, von, jetzt, grund, vonGeraetId]);
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Geräte, von denen die Touren schon übergeben wurden (#544), je Gerät und Tour einmal: [{ tour_id, geraet_id, kennung, zuletzt_gesehen }] */
async function uebergabenZuTouren(tourIds) {
  if (!tourIds.length) return [];
  const [rows] = await getPool().query(
    `SELECT DISTINCT p.tour_id, p.geraet_id, g.kennung, g.zuletzt_gesehen FROM fahrer_tour_protokoll p JOIN fahrer_geraet g ON g.id = p.geraet_id
      WHERE p.tour_id IN (?) AND p.aktion = 'uebergabe' ORDER BY p.tour_id, g.kennung`, [tourIds]);
  return rows;
}

/** Alle aktiven Artikel; zusätzlich inaktive, die in den geladenen Touren noch vorkommen (#552). */
async function artikel(auchNummern = []) {
  const extra = [...new Set(auchNummern)];
  const [rows] = await getPool().query(
    `SELECT artikel_nr, bezeichnung, typ, gasart, kategorie, kg_fuellung, un_nr, gefahrklasse, ggvs_faktor, befoerderungskategorie,
            bezadr, fuellgewicht_kg, leergewicht_kg, fuellmenge, fuellmenge_einheit, preis_netto_cent, mwst_satz, pfand_artikel_nr, kaufflasche_artikel_nr, aktiv, geaendert_am
       FROM gas_artikel WHERE aktiv = 1${extra.length ? ' OR artikel_nr IN (?)' : ''} ORDER BY artikel_nr`,
    extra.length ? [extra] : []);
  return rows;
}

async function tourNachId(id) {
  const [rows] = await getPool().execute(`SELECT ${TOUR_FELDER} FROM ${TOUR_JOIN} WHERE t.id = ?`, [id]);
  return rows[0] || null;
}

async function stoppNachId(id) {
  const [rows] = await getPool().execute('SELECT id, tour_id, kunde_nr, status FROM fahrer_stopp WHERE id = ?', [id]);
  return rows[0] || null;
}

/** 'ok' | 'fehler' | null – Stand eines schon eingegangenen Ereignisses. */
async function ereignisStatus(uuid) {
  const [rows] = await getPool().execute('SELECT status FROM fahrer_ereignis WHERE uuid = ?', [uuid]);
  return rows[0]?.status || null;
}

async function lsStand(geraetId) {
  const [rows] = await getPool().execute('SELECT ls_stand FROM fahrer_geraet WHERE id = ?', [geraetId]);
  return Number(rows[0]?.ls_stand) || 0;
}

/** LS- und BV-Stand (#516) eines Geräts für Antworten an die App. */
async function staende(geraetId) {
  const [rows] = await getPool().execute('SELECT ls_stand, bv_stand FROM fahrer_geraet WHERE id = ?', [geraetId]);
  return { lsStand: Number(rows[0]?.ls_stand) || 0, bvStand: Number(rows[0]?.bv_stand) || 0 };
}

/** Höchste Nummer der Tauschbelege (#734) eines Geräts, aus seinen Ereignissen; auch abgelehnte sind schon vergeben. */
async function tbStand(geraetId) {
  const [rows] = await getPool().execute(
    `SELECT MAX(CAST(SUBSTRING_INDEX(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.tb_nummer')), '-', -1) AS UNSIGNED)) AS stand
       FROM fahrer_ereignis WHERE geraet_id = ? AND typ = 'stopp.tausch' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.tb_nummer')) LIKE 'TB-%'`, [geraetId]);
  return Number(rows[0]?.stand) || 0;
}

/** Beleg nach Nummer (LS-… oder BV-…), z. B. für das Storno eines Barverkaufs (#516). */
async function belegNachNummer(nummer) {
  const [rows] = await getPool().execute(
    'SELECT ls_nummer, belegart, geraet_id, erstellt_am, storniert_am FROM fahrer_beleg WHERE ls_nummer = ?', [nummer]);
  return rows[0] || null;
}

/** Einstellung der Fahrer-App (#516), z. B. storno_pin. */
const einstellung = (schluessel) => require('./fahrerEinstellungen').lesen(schluessel);

/**
 * Nach Tourende (#518): Bestellungen von Stopps, die nicht beliefert wurden (nicht angetroffen oder nie bearbeitet),
 * werden wieder frei und können neu eingeplant werden. Beliefert bleibt belegt. Der Stopp behält seinen Status.
 * Gilt für das Ende am Tablet und im Büro (fahrerTourPlanung.setzeStatus).
 */
async function gibNichtGelieferteFrei(conn, tourId) {
  await conn.execute("UPDATE fahrer_stopp SET bestell_sperre = NULL WHERE tour_id = ? AND status IN ('offen', 'nicht_angetroffen')", [tourId]);
}

/**
 * Bestellung nach einem Stopp-Ereignis, das erst nach dem Tourende ankommt (#544): Beim Tourende wurde sie frei, weil der
 * Stopp nicht beliefert war. Kommt der Beleg vom ausgefallenen Tablet nach, ist sie wieder belegt, sonst würde sie ein
 * zweites Mal ausgeliefert. Ist sie schon neu eingeplant, bleibt es dabei (IGNORE: eindeutiger Index auf bestell_sperre),
 * der Beleg wird trotzdem angenommen. Umgekehrt gibt „nicht ausgeliefert“ sie nach dem Tourende frei.
 */
async function gleicheBestellSperreAb(conn, { stoppId, status }) {
  if (status === 'beliefert') {
    const [r] = await conn.execute(
      "UPDATE IGNORE fahrer_stopp SET bestell_sperre = bestell_id WHERE id = ? AND status = 'beliefert' AND bestell_id IS NOT NULL AND bestell_sperre IS NULL", [stoppId]);
    if (r.warningStatus) console.warn(`[Fahrer] Stopp ${stoppId} ist beliefert, seine Bestellung steckt aber schon in einer anderen Tour`);
  } else if (status === 'nicht_angetroffen') {
    await conn.execute(
      `UPDATE fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id SET s.bestell_sperre = NULL
        WHERE s.id = ? AND s.status = 'nicht_angetroffen' AND t.status IN ('beendet', 'storniert')`, [stoppId]);
  }
}

/** Eine Änderung aus der Fachlogik innerhalb der Buchungs-Transaktion anwenden. */
async function wendeAn(conn, a, ereignisId) {
  switch (a.art) {
    case 'tourStart':
      await conn.execute(
        "UPDATE fahrer_tour SET status = 'unterwegs', geraet_id = ?, gestartet_am = ? WHERE id = ? AND status = 'freigegeben'",
        [a.geraetId, a.zeit, a.tourId]
      );
      return;
    case 'tourEnde': {
      // Mit Gerät (#544): Übernimmt das Handy im selben Moment, beendet das alte Tablet die Tour nicht mehr.
      const [r] = await conn.execute(
        "UPDATE fahrer_tour SET status = 'beendet', beendet_am = ?, beendet_durch = 'fahrer' WHERE id = ? AND status = 'unterwegs' AND geraet_id = ?",
        [a.zeit, a.tourId, a.geraetId]
      );
      if (r.affectedRows) await gibNichtGelieferteFrei(conn, a.tourId);
      return;
    }
    case 'stoppStatus': {
      // auchOhneBeleg (#544): „schon erledigt“ zurücknehmen. Mit Beleg oder Tausch (#734) bleibt der Stopp beliefert.
      const ohneBeleg = a.auchOhneBeleg ? " OR (status = 'beliefert' AND NOT EXISTS (SELECT 1 FROM fahrer_beleg b WHERE b.stopp_id = fahrer_stopp.id)"
        + ` AND NOT EXISTS (SELECT 1 FROM fahrer_ereignis x WHERE x.tour_id = fahrer_stopp.tour_id AND x.stopp_id = fahrer_stopp.id AND ${gueltigerTausch('x')}))` : '';
      await conn.execute(
        `UPDATE fahrer_stopp SET status = ? WHERE id = ? AND (status IN (${platzhalter(a.nurAus.length)})${ohneBeleg})`,
        [a.status, a.stoppId, ...a.nurAus]
      );
      await gleicheBestellSperreAb(conn, a);
      return;
    }
    case 'beleg': {
      const b = a.beleg;
      await conn.execute(
        `INSERT INTO fahrer_beleg (ls_nummer, belegart, ereignis_id, geraet_id, employee_id, tour_id, stopp_id, kunde_nr, manuell, kunde_name,
           kunde_adresse, erstellt_am, unterzeichner,
           unterschrift_png, verkaeufer, zahlart, summe_netto_cent, summe_brutto_cent, markierung)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [b.lsNummer, b.belegart || 'LS', ereignisId, b.geraetId, b.employeeId, b.tourId, b.stoppId, b.kundeNr, b.manuell ? 1 : 0, b.kundeName || null,
          b.kundeAdresse || null, b.erstelltAm, b.unterzeichner,
          b.unterschriftPng, b.verkaeufer || null, b.zahlart || null, b.summeNettoCent ?? null, b.summeBruttoCent ?? null, b.markierung]
      );
      for (const p of a.positionen) {
        await conn.execute(
          'INSERT INTO fahrer_beleg_position (ls_nummer, artikel_nr, bezeichnung, soll, geliefert, leergut, preis_netto_cent, mwst_satz) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [b.lsNummer, p.artikelNr, p.bezeichnung, p.soll, p.geliefert, p.leergut, p.preisNettoCent ?? null, p.mwstSatz ?? null]
        );
      }
      return;
    }
    case 'lsStand':
      await conn.execute('UPDATE fahrer_geraet SET ls_stand = GREATEST(ls_stand, ?) WHERE id = ?', [a.stand, a.geraetId]);
      return;
    case 'bvStand':
      await conn.execute('UPDATE fahrer_geraet SET bv_stand = GREATEST(bv_stand, ?) WHERE id = ?', [a.stand, a.geraetId]);
      return;
    case 'storno':
      // Nur einmal: Ein zweites Storno ändert nichts (die Fachregel lehnt es vorher ab).
      await conn.execute(
        `UPDATE fahrer_beleg SET storniert_am = ?, storno_grund = ?, storno_verkaeufer = ?, storno_ereignis_id = ?
          WHERE ls_nummer = ? AND belegart = 'BV' AND storniert_am IS NULL`,
        [a.storniertAm, a.grund, a.verkaeufer || null, ereignisId, a.lsNummer]
      );
      return;
    default:
      throw new Error(`Unbekannte Änderung ${a.art}`);
  }
}

/**
 * Ereignis samt Änderungen in einer Transaktion buchen.
 * 'doppelt': UUID ist schon erfolgreich gebucht. Ein früher abgelehntes Ereignis wird neu bewertet und überschrieben.
 * Wirft FahrerFehler 'ls_doppelt', wenn die LS-Nummer schon zu einem anderen Ereignis gehört.
 */
async function bucheEreignis({ ereignis: e, aenderungen = [] }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [alt] = await conn.execute('SELECT id, status FROM fahrer_ereignis WHERE uuid = ? FOR UPDATE', [e.uuid]);
    if (alt[0]?.status === 'ok') { await conn.rollback(); return 'doppelt'; }
    const werte = [e.geraetId, e.employeeId, e.typ, e.lfd, e.geraetZeit, e.tourId, e.stoppId, e.status, e.fehlerCode, e.fehlerText, e.markierung, e.payload];
    let id;
    if (alt[0]) {
      id = alt[0].id;
      await conn.execute(
        `UPDATE fahrer_ereignis SET geraet_id = ?, employee_id = ?, typ = ?, lfd = ?, geraet_zeit = ?, tour_id = ?, stopp_id = ?,
           status = ?, fehler_code = ?, fehler_text = ?, markierung = ?, payload = ?, eingegangen_am = ? WHERE id = ?`,
        [...werte, e.eingegangenAm, id]
      );
    } else {
      const [r] = await conn.execute(
        `INSERT INTO fahrer_ereignis (uuid, geraet_id, employee_id, typ, lfd, geraet_zeit, tour_id, stopp_id, status, fehler_code, fehler_text, markierung, payload, eingegangen_am)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [e.uuid, ...werte, e.eingegangenAm]
      );
      id = r.insertId;
    }
    for (const a of aenderungen) await wendeAn(conn, a, id);
    await conn.commit();
    return 'neu';
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY' && /uq_fahrer_ereignis_uuid/.test(err.message)) return 'doppelt';
    if (err.code === 'ER_DUP_ENTRY' && /fahrer_beleg\.PRIMARY|'PRIMARY'/.test(err.message)) {
      throw new FahrerFehler(409, 'ls_doppelt', 'LS-Nummer ist schon zu einem anderen Ereignis gebucht');
    }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  gibNichtGelieferteFrei,
  letzteMeldung,
  ladbareTouren,
  stoppsZuTouren,
  positionenZuStopps,
  gebuchtZuTouren,
  setzeGeraet,
  uebergabenZuTouren,
  artikel,
  tourNachId,
  stoppNachId,
  ereignisStatus,
  lsStand,
  staende,
  tbStand,
  belegNachNummer,
  einstellung,
  bucheEreignis,
  wendeAn, // Beleg am PC (#724): dieselben Schritte in eigener Transaktion
};
