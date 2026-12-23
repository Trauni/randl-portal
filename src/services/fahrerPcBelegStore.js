/**
 * Beleg am PC (#724): Datenbank. Schreibt über dieselben Schritte wie ein Beleg vom Gerät (fahrerTouren.wendeAn), in einer
 * Transaktion mit gesperrter Zeile des Büro-Geräts (über den eindeutigen Index kennung, sonst sperrt InnoDB alle Geräte). Die Sperre macht die Nummer lückenlos und verhindert zwei Belege zur
 * selben Bestellung, wenn zwei Leute gleichzeitig speichern.
 */
const { getPool } = require('../db');
const { FahrerFehler } = require('./fahrerKrypto');
const { wendeAn } = require('./fahrerTouren');

/** Artikel für die Auswahl: alle aktiven, dazu die genannten (Bestellung mit inzwischen inaktivem Artikel). */
const artikel = (auch) => require('./fahrerTouren').artikel(auch);

/**
 * Beleg speichern. b: { vorgang, art, kundeNr, kundeName, kundeAdresse, bestellId, lagerOrtId, empfaenger, verkaeufer, positionen, summen, eingabe, jetzt }
 * Ergebnis: { nummer, doppelt, eingabe } – doppelt: derselbe Vorgang war schon gespeichert (zweimal geklickt, Antwort verloren),
 * eingabe ist dann die damals gespeicherte.
 */
async function speichere(b) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[g]] = await conn.execute("SELECT id, kennung, ls_stand, bv_stand, gesperrt_am FROM fahrer_geraet WHERE kennung = 'BUERO' FOR UPDATE");
    if (!g) throw new FahrerFehler(503, 'nicht_eingerichtet', 'Das Büro-Gerät fehlt (Migration #724 nicht eingespielt)');
    const alt = await zuVorgang(b.vorgang, conn);
    if (alt) { await conn.rollback(); return { ...alt, doppelt: true }; }
    if (g.gesperrt_am) throw new FahrerFehler(409, 'geraet_gesperrt', `Belege am PC sind gesperrt (Gerät ${g.kennung})`);
    if (b.bestellId) {
      const [[schon]] = await conn.execute('SELECT ls_nummer FROM fahrer_beleg WHERE bestell_id = ? AND storniert_am IS NULL LIMIT 1', [b.bestellId]);
      if (schon) throw new FahrerFehler(409, 'bestellung_hat_beleg', `Zu dieser Bestellung gibt es schon den Beleg ${schon.ls_nummer}`);
      const [[tour]] = await conn.execute(
        `SELECT t.bezeichnung FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id
          WHERE s.bestell_sperre = ? OR (s.bestell_id = ? AND s.status = 'beliefert' AND t.status <> 'storniert') LIMIT 1`, [b.bestellId, b.bestellId]);
      if (tour) throw new FahrerFehler(409, 'bestellung_belegt', `Die Bestellung steckt in der Tour „${tour.bezeichnung}“`);
    }

    const bv = b.art === 'BV';
    const stand = (Number(bv ? g.bv_stand : g.ls_stand) || 0) + 1;
    const nummer = `${b.art}-${g.kennung}-${String(stand).padStart(4, '0')}`;
    const payload = {
      id: b.vorgang, typ: 'beleg.erstellt', geraet: g.kennung, zeit: b.jetzt.toISOString(), ls_nummer: nummer, erstellt_am: b.jetzt.toISOString(),
      kunde_nr: b.kundeNr, kunde_name: b.kundeName, kunde_adresse: b.kundeAdresse, bestell_id: b.bestellId, lager_ort_id: b.lagerOrtId,
      unterzeichner: b.empfaenger, verkaeufer: b.verkaeufer, zahlart: bv ? 'bar' : null, summen: b.summen, positionen: b.positionen, eingabe: b.eingabe,
    };
    const [r] = await conn.execute(
      `INSERT INTO fahrer_ereignis (uuid, geraet_id, employee_id, typ, lfd, geraet_zeit, tour_id, stopp_id, status, fehler_code, fehler_text, markierung, payload, eingegangen_am)
       VALUES (?, ?, NULL, 'beleg.erstellt', ?, ?, NULL, NULL, 'ok', NULL, NULL, 'ohne_tour', ?, ?)`,
      [b.vorgang, g.id, (Number(g.ls_stand) || 0) + (Number(g.bv_stand) || 0) + 1, b.jetzt, JSON.stringify(payload), b.jetzt]);
    await wendeAn(conn, {
      art: 'beleg',
      beleg: {
        lsNummer: nummer, belegart: b.art, geraetId: g.id, employeeId: null, tourId: null, stoppId: null, kundeNr: b.kundeNr, manuell: false,
        kundeName: b.kundeName, kundeAdresse: b.kundeAdresse, erstelltAm: b.jetzt, unterzeichner: b.empfaenger, unterschriftPng: null,
        verkaeufer: b.verkaeufer, zahlart: bv ? 'bar' : null, summeNettoCent: b.summen?.nettoCent ?? null, summeBruttoCent: b.summen?.bruttoCent ?? null,
        markierung: 'ohne_tour',
      },
      positionen: b.positionen,
    }, r.insertId);
    await conn.execute('UPDATE fahrer_beleg SET lager_ort_id = ?, bestell_id = ? WHERE ls_nummer = ?', [b.lagerOrtId, b.bestellId, nummer]);
    await wendeAn(conn, { art: bv ? 'bvStand' : 'lsStand', geraetId: g.id, stand }, r.insertId);
    await conn.commit();
    return { nummer, doppelt: false };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Schon gespeicherter Vorgang: { nummer, eingabe } oder null. */
async function zuVorgang(vorgang, conn = getPool()) {
  const [[r]] = await conn.execute('SELECT b.ls_nummer, ev.payload FROM fahrer_ereignis ev JOIN fahrer_beleg b ON b.ereignis_id = ev.id WHERE ev.uuid = ?', [vorgang]);
  return r ? { nummer: r.ls_nummer, eingabe: JSON.parse(r.payload || '{}').eingabe ?? null } : null;
}

module.exports = { artikel, speichere, zuVorgang };
