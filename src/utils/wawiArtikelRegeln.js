/**
 * Warenwirtschaft (#682, PR 8): Regeln ohne Datenbank für den eigenen Einkaufspreis, den Einstand und das Flaschenkonto.
 */
const { WawiFehler, einstandCent } = require('./wawiRegeln');

const runde = (n) => Math.round(n * 100) / 100;
const BASEN = { stueck: 'Stück', kg: 'kg', l: 'Liter', m: 'Meter' };

/** Gültiger eigener Preis an einem Tag: größtes gueltig_ab ≤ tag, bei Gleichstand die jüngste Zeile. */
function eigenerPreisAm(preise, tag) {
  let best = null;
  for (const p of preise || []) {
    const ab = String(p.gueltig_ab).slice(0, 10);
    if (ab > tag) continue;
    if (!best || ab > String(best.gueltig_ab).slice(0, 10) || (ab === String(best.gueltig_ab).slice(0, 10) && Number(p.id) > Number(best.id))) best = p;
  }
  return best;
}

/** Menge der Basis in einem Gebinde: kg aus kg_fuellung oder Füllmenge in kg, Liter aus der Füllmenge in l. */
function basisJeGebinde(a, basis) {
  if (basis === 'stueck' || basis === 'm') return 1;
  if (basis === 'kg') {
    const kg = Number(a.kg_fuellung) || (a.fuellmenge_einheit === 'kg' ? Number(a.fuellmenge) : 0) || Number(a.fuellgewicht_kg);
    return kg > 0 ? kg : null;
  }
  if (basis === 'l') {
    const l = a.fuellmenge_einheit === 'l' ? Number(a.fuellmenge) : 0;
    return l > 0 ? l : null;
  }
  return null;
}

/**
 * Einstand einer Abgangszeile in Cent: zuerst der eigene Preis des Artikels, sonst die Preisgruppe (gas_ek_preis).
 * eigene: Zeilen aus artikel_ek_preis dieses Artikels; gruppen: Zeilen aus gas_ek_preis. Ohne Preis: null.
 */
function einstand(a, mengeBetrag, { eigene = [], gruppen = [] } = {}, tag) {
  if (!a || !mengeBetrag) return null;
  const p = eigenerPreisAm(eigene, tag);
  if (p) {
    const je = basisJeGebinde(a, p.basis);
    if (je != null) return Math.round(Number(p.preis_cent) * je * Math.abs(mengeBetrag));
  }
  return einstandCent(a, mengeBetrag, gruppen, tag);
}

const istTag = (t) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t || ''))) return false;
  const [j, m, d] = t.split('-').map(Number);
  return new Date(j, m - 1, d).getDate() === d;
};

/** Eingabe eines eigenen Einkaufspreises: { preis (Euro, Komma erlaubt), basis, gueltig_ab, lieferant, notiz }. */
function pruefeEkPreis(e) {
  const preis = Number(String(e.preis ?? '').replace(',', '.'));
  if (!Number.isFinite(preis) || preis <= 0 || preis > 1000000) throw new WawiFehler('Preis: Betrag in Euro größer als 0');
  if (Math.abs(Math.round(preis * 100) - preis * 100) > 1e-6) throw new WawiFehler('Preis: höchstens zwei Nachkommastellen (ganze Cent)');
  const basis = String(e.basis || 'stueck');
  if (!BASEN[basis]) throw new WawiFehler('Basis: Stück, kg, Liter oder Meter');
  const ab = String(e.gueltig_ab || '').trim();
  if (!istTag(ab)) throw new WawiFehler('„Gültig ab“ als Datum JJJJ-MM-TT');
  const text = (v, max, name) => {
    const t = String(v ?? '').trim();
    if (t.length > max) throw new WawiFehler(`${name}: höchstens ${max} Zeichen`);
    return t || null;
  };
  return { preisCent: Math.round(preis * 100), basis, gueltigAb: ab, lieferant: text(e.lieferant, 120, 'Lieferant'), notiz: text(e.notiz, 200, 'Notiz') };
}

/** Anfangsstand des Flaschenkontos: { kunde_nr, artikel_nr, menge (ganze oder halbe Zahl, auch negativ), stand_am, notiz }. */
function pruefeAnfang(e) {
  const kundeNr = String(e.kunde_nr ?? '').trim();
  if (!kundeNr || kundeNr.length > 20) throw new WawiFehler('Kundennummer fehlt');
  const artikelNr = String(e.artikel_nr ?? '').trim();
  if (!artikelNr) throw new WawiFehler('Pfandartikel fehlt');
  const menge = Number(String(e.menge ?? '').replace(',', '.'));
  if (!Number.isFinite(menge) || Math.abs(menge) > 99999) throw new WawiFehler('Menge: Zahl erwartet');
  const standAm = String(e.stand_am ?? '').trim();
  if (!istTag(standAm)) throw new WawiFehler('Stand am: Datum JJJJ-MM-TT');
  const notiz = String(e.notiz ?? '').trim();
  if (notiz.length > 200) throw new WawiFehler('Notiz: höchstens 200 Zeichen');
  return { kundeNr, artikelNr, menge: runde(menge), standAm, notiz: notiz || null };
}

/**
 * Flaschenkonto eines Kunden je Pfandartikel.
 * starts:   jüngster Anfangsstand je Artikel [{ artikel_id, artikel_nr, menge, stand_am }]
 * tage:     Buchungen am Zähler „Beim Kunden“ je Artikel und Tag [{ artikel_id, artikel_nr, tag: 'YYYY-MM-DD', menge }]
 * Mit Anfangsstand zählen nur Buchungen ab dessen Stichtag; ohne alle (gebucht wird ohnehin erst ab buchen_ab).
 * @returns [{ artikel_id, artikel_nr, anfang, anfangAm, veraenderung, saldo, letzte }] nach Artikelnummer
 */
function flaschenkonto(starts, tage) {
  const m = new Map();
  const zeile = (id, nr) => {
    if (!m.has(id)) m.set(id, { artikel_id: id, artikel_nr: nr, anfang: null, anfangAm: null, veraenderung: 0, letzte: null });
    return m.get(id);
  };
  for (const s of starts || []) {
    const z = zeile(Number(s.artikel_id), s.artikel_nr);
    z.anfang = Number(s.menge);
    z.anfangAm = String(s.stand_am).slice(0, 10);
  }
  for (const t of tage || []) {
    const z = zeile(Number(t.artikel_id), t.artikel_nr);
    const tag = String(t.tag).slice(0, 10);
    if (z.anfangAm && tag < z.anfangAm) continue;
    z.veraenderung = runde(z.veraenderung + Number(t.menge));
    if (!z.letzte || tag > z.letzte) z.letzte = tag;
  }
  return [...m.values()]
    .map((z) => ({ ...z, saldo: runde((z.anfang || 0) + z.veraenderung) }))
    .sort((a, b) => String(a.artikel_nr).localeCompare(String(b.artikel_nr)));
}

module.exports = { BASEN, eigenerPreisAm, basisJeGebinde, einstand, pruefeEkPreis, pruefeAnfang, flaschenkonto };
