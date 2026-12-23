/**
 * Warenwirtschaft (#682, PR 4): Reservierungen. Reine Funktionen ohne Datenbank.
 *
 * Quellen (HANDOFF-682, 6.4):
 *   shop  offene Bestellungen aus der Shop-API (istOffen, dieselbe Regel wie in der Disposition), eine Zeile je Bestellung und Artikel,
 *         am Standard-Lager, fällig am Bestelltag (Shop-Bestellungen haben kein Lieferdatum)
 *   tour  Stopps geplanter Touren (entwurf, freigegeben), am Lagerort der Ladebasis (sonst Standard-Lager), fällig am
 *         Tourdatum. Eine Bestellung in einer Tour ist in der Disposition „belegt“ und nicht mehr offen: die
 *         Tour-Reservierung ersetzt so die Shop-Reservierung, nichts zählt doppelt.
 *   hand  von Hand; verfällt 3 Tage nach Fälligkeit
 *
 * Reserviert mindert nie den Bestand. Verfügbar = Voll (Pfandartikel: Leergut, sonst Stück) minus reserviert.
 * Gedeckt wird nach Fälligkeit: die früheste Reservierung zuerst.
 */
const { fuehrtBestand, hatBestand, WawiFehler } = require('./wawiRegeln');
const { istOffen, artikelNr: shopArtikelNr } = require('../services/fahrerPlanung');

const VERFALL_TAGE = 3;
const runde = (n) => Math.round(n * 100) / 100;
const zahl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));
const pad = (n) => String(n).padStart(2, '0');
/** Datum (lokal) als JJJJ-MM-TT, aus Date oder Text. */
function tag(v) {
  if (!v) return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !v.includes('T')) return v.slice(0, 10);
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const plusTage = (t, n) => { const [j, m, d] = t.split('-').map(Number); return tag(new Date(j, m - 1, d + n)); };

/** Zustand, gegen den eine Reservierung zählt. */
const zustandFuer = (a) => (a?.typ === 'F' ? 'voll' : a?.typ === 'P' ? 'leer' : 'stueck');

const schluessel = (z) => `${z.quelle}|${z.quelleRef}|${z.artikelId}`;

/**
 * Soll-Reservierungen aus Shop und Touren.
 * bestellungen: Antwort der Shop-API oder null (nicht erreichbar: dann keine Shop-Zeilen und shopBekannt = false)
 * belegt:       Set der Bestell-IDs in Touren (fahrer_stopp.bestell_sperre)
 * stopps:       [{ id, tour_id, tour_datum, ladebasis_id, bestell_id, kunde_nr, kunde_name, status, positionen: [{ artikel_nr, soll_menge }] }]
 *               nur Stopps von Touren in entwurf oder freigegeben
 * artikel:      { [artikel_nr]: Stammzeile }
 * kontext:      { orte: Map(id → Ort), ladebasisOrte: Map(ladebasis_id → Ort), standardLagerId }
 * abMs:         Stichtag „Bestellungen ab“ wie in der Disposition (ältere Bestellungen werden nicht reserviert), null = alle
 * vermerke:     von Hand „ausgeliefert“ oder „offen“ aus der Disposition, Map wie bei istOffen
 * @returns { zeilen, hinweise, shopBekannt }
 */
function sollReservierungen({ bestellungen, belegt, stopps, artikel, kontext, abMs = null, vermerke = null }) {
  const offen = (b) => istOffen(b, belegt, { abMs, vermerke });
  const m = new Map();
  const hinweise = new Set();
  const standard = kontext.standardLagerId ? kontext.orte.get(Number(kontext.standardLagerId)) : null;
  const plus = (basis, nr, menge) => {
    const n = nr == null ? '' : String(nr).trim();
    const q = zahl(menge);
    if (!n || q <= 0) return;
    const a = artikel[n];
    if (!a) { hinweise.add(`Artikel ${n} nicht im Stamm`); return; }
    if (!fuehrtBestand(a)) return;
    const z = { ...basis, artikelId: a.id, artikelNr: a.artikel_nr, menge: 0 };
    const k = schluessel(z);
    const alt = m.get(k) || z;
    alt.menge = runde(alt.menge + q);
    m.set(k, alt);
  };

  const shopBekannt = Array.isArray(bestellungen);
  if (shopBekannt) {
    if (!standard) {
      if (bestellungen.some((b) => b && b.id != null && offen(b))) hinweise.add('Standard-Lager fehlt: Shop-Bestellungen werden nicht reserviert');
    } else {
      for (const b of bestellungen) {
        if (!b || b.id == null || !offen(b)) continue;
        const basis = {
          quelle: 'shop', quelleRef: String(b.id), bestellId: String(b.id), lagerOrtId: standard.id, faelligAm: tag(b.created_at),
          kundeNr: b.lexware_customer_number || b.customer_number || null, kundeName: b.customer_name || null,
        };
        for (const p of Array.isArray(b.items) ? b.items : []) plus(basis, shopArtikelNr(p), p.quantity ?? p.voll);
      }
    }
  }

  for (const s of stopps) {
    if (s.status === 'storniert') continue;
    const basisOrt = s.ladebasis_id ? kontext.ladebasisOrte.get(Number(s.ladebasis_id)) : null;
    const ort = basisOrt?.aktiv ? basisOrt : standard;
    if (!ort) { hinweise.add(`Tour ${s.tour_id}: Ladebasis ohne Lagerort und kein Standard-Lager`); continue; }
    const basis = {
      quelle: 'tour', quelleRef: String(s.id), bestellId: s.bestell_id || null, lagerOrtId: ort.id, faelligAm: tag(s.tour_datum),
      kundeNr: s.kunde_nr || null, kundeName: s.kunde_name || null, tourId: s.tour_id,
    };
    for (const p of s.positionen || []) plus(basis, p.artikel_nr, p.soll_menge);
  }
  return { zeilen: [...m.values()], hinweise: [...hinweise].sort(), shopBekannt };
}

/**
 * Warum eine offene Reservierung nicht mehr im Soll steht.
 * shop: storniert → aufgehoben; in einer Tour → aufgehoben (ersetzt durch Tour); sonst (als ausgeliefert vermerkt, vor dem Stichtag, nicht mehr gelistet) → erfüllt.
 * tour: Tour unterwegs oder beendet → erfüllt (Ware ist geladen, das Fahrzeug trägt sie); sonst → aufgehoben.
 * Ein Artikel, der aus der Bestellung oder dem Stopp entfernt wurde → aufgehoben.
 * info: { bestellungen: Map(id → Bestellung), belegt: Set, stopps: Map(stopp_id → { status, tour_status }), sollRefs: Set('quelle|ref') }
 */
function endeVon(r, info) {
  const ref = `${r.quelle}|${r.quelle_ref}`;
  if (info.sollRefs.has(ref)) return { status: 'aufgehoben', grund: 'Artikel nicht mehr in der Bestellung' };
  if (r.quelle === 'shop') {
    const b = info.bestellungen.get(String(r.quelle_ref));
    if (b?.status === 'cancelled') return { status: 'aufgehoben', grund: 'Bestellung storniert' };
    if (info.belegt.has(String(r.quelle_ref))) return { status: 'aufgehoben', grund: 'in einer Tour, dort reserviert' };
    return { status: 'erfuellt', grund: b ? 'Bestellung erledigt' : 'Bestellung nicht mehr offen' };
  }
  if (r.quelle === 'tour') {
    const s = info.stopps.get(String(r.quelle_ref));
    if (s && s.status !== 'storniert' && (s.tour_status === 'unterwegs' || s.tour_status === 'beendet')) return { status: 'erfuellt', grund: 'Tour geladen' };
    return { status: 'aufgehoben', grund: !s ? 'Stopp entfernt' : s.status === 'storniert' ? 'Stopp storniert' : s.tour_status === 'storniert' ? 'Tour storniert' : 'Tour nicht mehr geplant' };
  }
  return null;
}

/**
 * Vergleich Soll gegen Tabelle für die Quellen shop und tour.
 * alt: Zeilen aus lager_reservierung (quelle shop/tour, alle Status) { id, quelle, quelle_ref, artikel_id, lager_ort_id, menge, faellig_am, status }
 * @returns { schreiben: Soll-Zeilen, die neu sind oder sich geändert haben (inkl. wieder offen), beenden: [{ id, status, grund }] }
 */
function abgleichReservierungen(alt, soll, info) {
  const altMap = new Map(alt.map((r) => [`${r.quelle}|${r.quelle_ref}|${Number(r.artikel_id)}`, r]));
  const sollKeys = new Set(soll.zeilen.map(schluessel));
  const schreiben = soll.zeilen.filter((z) => {
    const r = altMap.get(schluessel(z));
    return !r || r.status !== 'offen' || zahl(r.menge) !== z.menge || Number(r.lager_ort_id) !== z.lagerOrtId || tag(r.faellig_am) !== z.faelligAm;
  });
  const sollRefs = new Set(soll.zeilen.map((z) => `${z.quelle}|${z.quelleRef}`));
  const beenden = [];
  for (const r of alt) {
    if (r.status !== 'offen' || sollKeys.has(`${r.quelle}|${r.quelle_ref}|${Number(r.artikel_id)}`)) continue;
    if (r.quelle === 'shop' && !soll.shopBekannt) continue;   // Shop nicht erreichbar: nichts beenden
    const e = endeVon(r, { ...info, sollRefs });
    if (e) beenden.push({ id: r.id, ...e });
  }
  return { schreiben, beenden };
}

/** Hand-Reservierungen, die verfallen: 3 Tage nach Fälligkeit. */
function verfallene(offene, heute) {
  const grenze = plusTage(tag(heute), -VERFALL_TAGE);
  return offene.filter((r) => r.quelle === 'hand' && r.status === 'offen' && tag(r.faellig_am) < grenze).map((r) => r.id);
}

/**
 * Deckung je Reservierung: Bestand am Ort im passenden Zustand, nach Fälligkeit verteilt.
 * offene:   [{ id, artikel_id, lager_ort_id, menge, faellig_am }]
 * bestand:  Map('ort|artikel' → { voll, leer, stueck })
 * artikelNachId: Map(id → Stammzeile); orte: Map(id → Ort)
 * @returns Map(id → { gedeckt: true|false|null, verfuegbar: Zahl vor dieser Reservierung oder null, grund })
 *          null = nicht beurteilbar (Ort ohne Bestand oder nicht gezählt)
 */
function deckung(offene, bestand, artikelNachId, orte) {
  const sortiert = [...offene].sort((a, b) => String(tag(a.faellig_am)).localeCompare(String(tag(b.faellig_am))) || Number(a.id) - Number(b.id));
  const rest = new Map();
  const out = new Map();
  for (const r of sortiert) {
    const ort = orte.get(Number(r.lager_ort_id));
    if (!ort || !hatBestand(ort)) { out.set(r.id, { gedeckt: null, verfuegbar: null, grund: 'Ort ohne Bestand' }); continue; }
    if (!ort.gezaehlt_am) { out.set(r.id, { gedeckt: null, verfuegbar: null, grund: 'nicht gezählt' }); continue; }
    const k = `${ort.id}|${Number(r.artikel_id)}`;
    if (!rest.has(k)) rest.set(k, zahl((bestand.get(k) || {})[zustandFuer(artikelNachId.get(Number(r.artikel_id)))]));
    const vorher = runde(rest.get(k));
    rest.set(k, runde(vorher - zahl(r.menge)));
    out.set(r.id, { gedeckt: vorher >= zahl(r.menge), verfuegbar: vorher, grund: null });
  }
  return out;
}

/** Eingabe „Von Hand reservieren“ prüfen. */
function pruefeHandReservierung(e, heute = new Date()) {
  const artikelNr = String(e.artikel_nr ?? '').trim();
  if (!artikelNr) throw new WawiFehler('Artikel fehlt');
  const menge = Number(String(e.menge ?? '').replace(',', '.'));
  if (!Number.isFinite(menge) || menge <= 0) throw new WawiFehler('Menge muss größer als 0 sein');
  if (menge > 99999) throw new WawiFehler('Menge zu groß');
  if (!/^\d+$/.test(String(e.lager_ort_id ?? ''))) throw new WawiFehler('Lagerort fehlt');
  const faellig = String(e.faellig_am ?? '').trim() || tag(heute);
  const [j, m, d] = faellig.split('-').map(Number);
  const dt = new Date(j, m - 1, d);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(faellig) || dt.getDate() !== d) throw new WawiFehler('Fällig am als JJJJ-MM-TT');
  const text = (v, max, name) => {
    const t = String(v ?? '').trim();
    if (t.length > max) throw new WawiFehler(`${name}: höchstens ${max} Zeichen`);
    return t || null;
  };
  return {
    artikelNr, menge: runde(menge), lagerOrtId: Number(e.lager_ort_id), faelligAm: faellig,
    kundeNr: text(e.kunde_nr, 20, 'Kundennummer'), kundeName: text(e.kunde_name, 160, 'Kunde'), notiz: text(e.notiz, 255, 'Notiz'),
  };
}

module.exports = { sollReservierungen, abgleichReservierungen, endeVon, verfallene, deckung, pruefeHandReservierung, zustandFuer, tag, plusTage, VERFALL_TAGE };
