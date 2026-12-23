/**
 * Warenwirtschaft (#682, PR 4): Reservierungen. Lauf alle 5 Minuten (Regeln in utils/wawiReservierRegeln.js).
 *
 * - Shop und Tour nur mit Schalter reservieren_auto; Hand-Reservierungen und ihr Verfall immer (wenn nicht WAWI_AUS).
 * - Die Shop-Bestellungen kommen mit höchstens einem GET je 5 Minuten (shopFetch, nur lesen). Auch „Jetzt aktualisieren“
 *   nimmt innerhalb von 5 Minuten die gemerkte Liste. Ist der Shop nicht erreichbar, bleiben Shop-Reservierungen stehen.
 * - Keine Bestellung und keine Tour wird verändert. Fahrer-Tabellen werden nur gelesen.
 * - Eine Verbindung, eine kurze Transaktion je Lauf. Läuft ein Lauf noch, startet kein zweiter.
 */
const crypto = require('node:crypto');
const { getPool } = require('../db');
const lager = require('./wawiLager');
const { ladebasisOrte } = require('../utils/wawiTourRegeln');
const R = require('../utils/wawiReservierRegeln');
const { WawiFehler } = require('../utils/wawiRegeln');
const { abMs: istOffenAb, vermerkeAus } = require('./fahrerPlanung');

const SHOP_ABSTAND_MS = 5 * 60 * 1000;

let laeuft = false;
let letzterLauf = null;
let shopListe = null;   // { am: ms, bestellungen }

async function holeBestellungenVomShop() {
  const { shopFetch } = require('../routes/api/finance/shopClient');
  const res = await shopFetch('/admin/webshop-orders?limit=500');   // GET
  if (!res.ok) throw new Error(`Shop-API ${res.status}`);
  return (await res.json()).orders || [];
}

/** Bestellungen höchstens einmal je 5 Minuten holen; sonst die gemerkte Liste. Fehler: null (Shop unbekannt). */
async function bestellungen(holen, jetztMs) {
  if (shopListe && jetztMs - shopListe.am < SHOP_ABSTAND_MS) return { liste: shopListe.bestellungen, neuGeholt: false };
  try {
    const liste = await holen();
    shopListe = { am: jetztMs, bestellungen: liste };
    return { liste, neuGeholt: true };
  } catch (err) {
    shopListe = { am: jetztMs, bestellungen: null };   // auch ein Fehlversuch zählt: kein zweiter GET in 5 Minuten
    console.error('[WaWi-Reservierung] Shop:', err.message);
    return { liste: null, neuGeholt: true, fehler: err.message };
  }
}

async function geplanteStopps(conn) {
  const [stopps] = await conn.query(
    `SELECT s.id, s.tour_id, s.bestell_id, s.kunde_nr, s.kunde_name, s.status, t.datum AS tour_datum, t.ladebasis_id
       FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id
      WHERE t.status IN ('entwurf', 'freigegeben')`);
  if (!stopps.length) return [];
  const [pos] = await conn.query('SELECT stopp_id, artikel_nr, soll_menge FROM fahrer_stopp_position WHERE stopp_id IN (?)', [stopps.map((s) => s.id)]);
  const jeStopp = new Map();
  for (const p of pos) { if (!jeStopp.has(p.stopp_id)) jeStopp.set(p.stopp_id, []); jeStopp.get(p.stopp_id).push(p); }
  return stopps.map((s) => ({ ...s, positionen: jeStopp.get(s.id) || [] }));
}

async function stoppStand(conn, ids) {
  if (!ids.length) return new Map();
  const [rows] = await conn.query(
    'SELECT s.id, s.status, t.status AS tour_status FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id WHERE s.id IN (?)', [ids.map(Number)]);
  return new Map(rows.map((r) => [String(r.id), r]));
}

/** Ein Durchgang. */
async function lauf({ pool = getPool(), jetzt = new Date(), holen = holeBestellungenVomShop } = {}) {
  const schalter = await lager.schalter(pool);
  if (!schalter.aktiv) return { aus: true };
  const auto = schalter.werte.reservieren_auto === '1';
  const shop = auto ? await bestellungen(holen, jetzt.getTime()) : { liste: null };

  const conn = await pool.getConnection();
  try {
    const ergebnis = { neu: 0, geaendert: 0, beendet: 0, verfallen: 0, hinweise: [], shop: auto ? (shop.liste ? 'ok' : 'nicht erreichbar') : 'aus', shopNeuGeholt: !!shop.neuGeholt };
    // gelesen wird vor der Transaktion, geschrieben in einer kurzen
    let plan = null;
    if (auto) {
      const [artikelKarte, orte, stopps, [belegtRows], [alt]] = [
        await lager.artikelKarte(conn), await lager.orte(conn), await geplanteStopps(conn),
        // wie fahrerTourPlanung.belegteBestellungen (#544)
        await conn.query("SELECT COALESCE(s.bestell_sperre, s.bestell_id) AS bestell_sperre FROM fahrer_stopp s JOIN fahrer_tour t ON t.id = s.tour_id WHERE s.bestell_sperre IS NOT NULL OR (s.status = 'beliefert' AND s.bestell_id IS NOT NULL AND t.status <> 'storniert')"),
        await conn.query("SELECT id, quelle, quelle_ref, artikel_id, lager_ort_id, menge, faellig_am, status FROM lager_reservierung WHERE quelle IN ('shop', 'tour')"),
      ];
      const belegt = new Set(belegtRows.map((r) => String(r.bestell_sperre)));
      // Stichtag aus Disposition → Einstellungen (fahrer_einstellung, nur gelesen)
      const [abRows] = await conn.query("SELECT wert FROM fahrer_einstellung WHERE schluessel = 'bestellungen_ab'");
      const abMs = istOffenAb(abRows[0]?.wert);
      // von Hand in der Disposition vermerkt: ausgeliefert oder offen (nur gelesen)
      const [vermerkRows] = await conn.query('SELECT bestell_id, vermerk FROM fahrer_bestell_vermerk');
      const [pcBelege] = await conn.query('SELECT bestell_id, ls_nummer FROM fahrer_beleg WHERE bestell_id IS NOT NULL AND storniert_am IS NULL');   // Belege vom PC (#724)
      const vermerke = vermerkeAus(vermerkRows, pcBelege);
      const kontext = { orte: new Map(orte.map((o) => [o.id, o])), ladebasisOrte: ladebasisOrte(orte), standardLagerId: schalter.werte.standard_lager_id };
      const soll = R.sollReservierungen({ bestellungen: shop.liste, belegt, stopps, artikel: artikelKarte, kontext, abMs, vermerke });
      const offeneTour = alt.filter((r) => r.quelle === 'tour' && r.status === 'offen').map((r) => r.quelle_ref);
      const info = {
        bestellungen: new Map((shop.liste || []).filter((b) => b && b.id != null).map((b) => [String(b.id), b])),
        belegt, stopps: await stoppStand(conn, offeneTour),
      };
      plan = R.abgleichReservierungen(alt, soll, info);
      ergebnis.hinweise = soll.hinweise;
      ergebnis.neu = plan.schreiben.filter((z) => !alt.some((r) => r.quelle === z.quelle && r.quelle_ref === z.quelleRef && Number(r.artikel_id) === z.artikelId)).length;
      ergebnis.geaendert = plan.schreiben.length - ergebnis.neu;
      ergebnis.beendet = plan.beenden.length;
    }
    // Schalter aus: automatische Reservierungen zählen nicht mehr (beim Wiedereinschalten öffnet der Lauf sie neu)
    let ausGeschaltet = [];
    if (!auto) {
      const [rows] = await conn.query("SELECT id FROM lager_reservierung WHERE quelle IN ('shop', 'tour') AND status = 'offen'");
      ausGeschaltet = rows.map((r) => r.id);
      ergebnis.beendet = ausGeschaltet.length;
    }
    const [offeneHand] = await conn.query("SELECT id, quelle, faellig_am, status FROM lager_reservierung WHERE quelle = 'hand' AND status = 'offen'");
    const verfallen = R.verfallene(offeneHand, jetzt);
    ergebnis.verfallen = verfallen.length;

    if ((plan && (plan.schreiben.length || plan.beenden.length)) || verfallen.length || ausGeschaltet.length) {
      await conn.beginTransaction();
      try {
        for (const z of plan?.schreiben || []) {
          await conn.query(
            `INSERT INTO lager_reservierung (artikel_id, artikel_nr, lager_ort_id, menge, faellig_am, quelle, quelle_ref, bestell_id, tour_id,
               kunde_nr, kunde_name, status, status_grund, von_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offen', NULL, 'Reservierung')
             ON DUPLICATE KEY UPDATE artikel_nr = VALUES(artikel_nr), lager_ort_id = VALUES(lager_ort_id), menge = VALUES(menge),
               faellig_am = VALUES(faellig_am), bestell_id = VALUES(bestell_id), tour_id = VALUES(tour_id), kunde_nr = VALUES(kunde_nr),
               kunde_name = VALUES(kunde_name), status = 'offen', status_grund = NULL`,
            [z.artikelId, z.artikelNr, z.lagerOrtId, z.menge, z.faelligAm || R.tag(jetzt), z.quelle, z.quelleRef, z.bestellId, z.tourId ?? null,
              z.kundeNr ? String(z.kundeNr).slice(0, 20) : null, z.kundeName ? String(z.kundeName).slice(0, 160) : null]);
        }
        for (const e of plan?.beenden || []) {
          await conn.query("UPDATE lager_reservierung SET status = ?, status_grund = ? WHERE id = ? AND status = 'offen'", [e.status, e.grund, e.id]);
        }
        if (ausGeschaltet.length) {
          await conn.query("UPDATE lager_reservierung SET status = 'aufgehoben', status_grund = 'Schalter reservieren_auto aus' WHERE id IN (?) AND status = 'offen'", [ausGeschaltet]);
        }
        if (verfallen.length) {
          await conn.query("UPDATE lager_reservierung SET status = 'verfallen', status_grund = ? WHERE id IN (?) AND status = 'offen'", [`${R.VERFALL_TAGE} Tage nach Fälligkeit`, verfallen]);
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    }
    return ergebnis;
  } finally {
    conn.release();
  }
}

/** Ein Lauf mit Sperre; wirft nie. */
async function einLauf(opts = {}) {
  if (laeuft) return { laeuftSchon: true };
  if (lager.ausGeschaltet()) { letzterLauf = { am: new Date(), aus: true }; return letzterLauf; }
  laeuft = true;
  try {
    const r = await lauf(opts);
    letzterLauf = { am: new Date(), ...r };
    if (r.neu || r.beendet || r.verfallen) console.log('[WaWi-Reservierung]', JSON.stringify(r));
    if (r.neu || r.geaendert || r.beendet || r.verfallen) require('./wawiWarnung').pruefeBald();   // verfügbar hat sich geändert (PR 5)
    return letzterLauf;
  } catch (err) {
    console.error('[WaWi-Reservierung] Lauf fehlgeschlagen:', err.message);
    letzterLauf = { am: new Date(), fehlgeschlagen: err.message };
    return letzterLauf;
  } finally {
    laeuft = false;
  }
}

/** Bestand je (Ort, Artikel) für die Deckung, nur für die angefragten Paare. */
async function bestandFuer(paare) {
  if (!paare.length) return new Map();
  const [rows] = await getPool().query(
    `SELECT lager_ort_id, artikel_id,
            SUM(CASE WHEN zustand = 'voll' THEN menge ELSE 0 END) AS voll,
            SUM(CASE WHEN zustand = 'leer' THEN menge ELSE 0 END) AS leer,
            SUM(CASE WHEN zustand = 'stueck' THEN menge ELSE 0 END) AS stueck
       FROM lager_bewegung WHERE (lager_ort_id, artikel_id) IN (?) GROUP BY lager_ort_id, artikel_id`, [paare]);
  return new Map(rows.map((r) => [`${r.lager_ort_id}|${r.artikel_id}`, { voll: Number(r.voll), leer: Number(r.leer), stueck: Number(r.stueck) }]));
}

/** Offene Reservierungen mit Deckung, nicht gedeckte zuerst; dazu die Zähler der Seite. */
async function liste({ jetzt = new Date(), ortId = null } = {}) {
  const pool = getPool();
  const [offen] = await pool.query(
    `SELECT r.id, r.artikel_id, r.artikel_nr, a.bezeichnung, a.typ, a.gasart, r.lager_ort_id, r.menge, r.faellig_am, r.quelle, r.quelle_ref,
            r.bestell_id, r.tour_id, r.kunde_nr, r.kunde_name, r.notiz, r.erstellt_am, r.von_name
       FROM lager_reservierung r LEFT JOIN gas_artikel a ON a.id = r.artikel_id
      WHERE r.status = 'offen' ${ortId ? 'AND r.lager_ort_id = ?' : ''}
      ORDER BY r.faellig_am, r.id`, ortId ? [Number(ortId)] : []);
  const orte = await lager.orte(pool);
  const ortMap = new Map(orte.map((o) => [o.id, o]));
  const artikelNachId = new Map(offen.map((r) => [Number(r.artikel_id), { typ: r.typ }]));
  const paare = [...new Set(offen.map((r) => `${r.lager_ort_id}|${r.artikel_id}`))].map((k) => k.split('|').map(Number));
  const deck = R.deckung(offen, await bestandFuer(paare), artikelNachId, ortMap);
  const zeilen = offen.map((r) => ({
    ...r, menge: Number(r.menge), faellig_am: R.tag(r.faellig_am), ort: ortMap.get(r.lager_ort_id)?.name || `Ort ${r.lager_ort_id}`, ...deck.get(r.id),
  })).sort((a, b) => (a.gedeckt === false ? 0 : 1) - (b.gedeckt === false ? 0 : 1) || a.faellig_am.localeCompare(b.faellig_am));

  const heute = R.tag(jetzt);
  const bis7 = R.plusTage(heute, 7);
  const [[heuteGeliefert]] = await pool.query(
    "SELECT COUNT(*) AS n FROM lager_reservierung WHERE status = 'erfuellt' AND geaendert_am >= ?", [`${heute} 00:00:00`]);
  return {
    zeilen,
    zahlen: {
      offeneAuftraege: new Set(zeilen.filter((z) => z.quelle === 'shop').map((z) => z.quelle_ref)).size,
      reserviert7Tage: zeilen.filter((z) => z.faellig_am <= bis7).reduce((n, z) => n + z.menge, 0),
      aufTour: new Set(zeilen.filter((z) => z.quelle === 'tour').map((z) => z.tour_id)).size,
      heuteErfuellt: Number(heuteGeliefert.n),
      nichtGedeckt: zeilen.filter((z) => z.gedeckt === false).length,
    },
  };
}

/** Summe offener Reservierungen je Artikel an einem Ort (Spalte „reserviert“ auf der Bestandsseite). */
async function reserviertAmOrt(ortId) {
  const [rows] = await getPool().query(
    "SELECT artikel_id, SUM(menge) AS menge FROM lager_reservierung WHERE status = 'offen' AND lager_ort_id = ? GROUP BY artikel_id", [Number(ortId)]);
  return new Map(rows.map((r) => [Number(r.artikel_id), Number(r.menge)]));
}

const nameVon = (u) => (u?.fullName || u?.username || '').slice(0, 120) || null;

async function legeAn(eingabe, user, { jetzt = new Date() } = {}) {
  const e = R.pruefeHandReservierung(eingabe, jetzt);
  const pool = getPool();
  const [[a]] = await pool.query('SELECT id, artikel_nr, typ, pfand_artikel_nr, bestand_fuehren FROM gas_artikel WHERE artikel_nr = ?', [e.artikelNr]);
  if (!a) throw new WawiFehler(`Artikel ${e.artikelNr} nicht im Stamm`);
  if (!require('../utils/wawiRegeln').fuehrtBestand(a)) throw new WawiFehler(`Artikel ${e.artikelNr} führt keinen Bestand`);
  const ort = await lager.ortNachId(e.lagerOrtId);
  if (!ort || !ort.aktiv) throw new WawiFehler('Lagerort unbekannt oder deaktiviert');
  const [res] = await pool.query(
    `INSERT INTO lager_reservierung (artikel_id, artikel_nr, lager_ort_id, menge, faellig_am, quelle, quelle_ref, kunde_nr, kunde_name, notiz, status, von_name)
     VALUES (?, ?, ?, ?, ?, 'hand', ?, ?, ?, ?, 'offen', ?)`,
    [a.id, a.artikel_nr, ort.id, e.menge, e.faelligAm, crypto.randomUUID(), e.kundeNr, e.kundeName, e.notiz, nameVon(user)]);
  return { id: res.insertId };
}

async function hebeAuf(id, user) {
  const [res] = await getPool().query(
    "UPDATE lager_reservierung SET status = 'aufgehoben', status_grund = ? WHERE id = ? AND quelle = 'hand' AND status = 'offen'",
    [`von Hand aufgehoben${nameVon(user) ? ` (${nameVon(user)})` : ''}`.slice(0, 120), Number(id)]);
  if (!res.affectedRows) throw new WawiFehler('Nur offene Reservierungen von Hand lassen sich aufheben');
  return { ok: true };
}

function status() { return { laeuft, letzterLauf, shopAbgerufen: shopListe ? new Date(shopListe.am) : null }; }

function starteZeitplan() {
  const cron = require('node-cron');
  cron.schedule('*/5 * * * *', () => { einLauf(); });
  console.log('[WaWi-Reservierung] Zeitplan aktiv (alle 5 Minuten; Shop und Touren nur mit Schalter reservieren_auto)');
}

/** Nur für Tests: gemerkte Shop-Liste vergessen. */
function _vergiss() { shopListe = null; letzterLauf = null; }

module.exports = { lauf, einLauf, liste, reserviertAmOrt, legeAn, hebeAuf, status, starteZeitplan, SHOP_ABSTAND_MS, _vergiss };
