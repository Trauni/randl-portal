/**
 * Beleg am PC (#724): Lieferschein oder Barverkauf ohne Tablet. Fachregeln ohne Datenbank.
 *
 * Der Beleg geht danach denselben Weg wie einer vom Lager-Tablet: Belegliste, Abgleich der Warenwirtschaft (vom gewählten
 * Lagerort), Sammelmail (BV), „an Lexware“ (LS). Er gehört dem Büro-Gerät (Rolle buero, Kennung BUERO).
 * - Keine Unterschrift. Wer die Ware bekommen hat, kann als Name dazu (unterzeichner), ohne Unterschriftsbild.
 * - Preise kommen beim Barverkauf immer aus dem Artikelstamm, nie aus der Eingabe.
 * - Mit Bestellung: Kunde und bestellte Mengen kommen aus der Bestellung. Nicht mitgegebene Artikel der Bestellung stehen
 *   mit 0 auf dem Beleg, damit der Abgleich vor Lexware die Abweichung zeigt.
 */
const { FahrerFehler } = require('./fahrerKrypto');
const { summen } = require('./fahrerBelegPdf');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MENGE = 9999;
const NICHT_WAEHLBAR = new Set(['D', 'V', 'P']); // Dienstleistung, Provision; Pfand rechnet die Lexware-Übergabe selbst
const ORT_ARTEN = new Set(['lager', 'aussenlager']); // nicht Fahrzeug: Dessen Bestand gehört zur Tour und ihrer Rückladung

const fehler = (code, text, status = 400) => { throw new FahrerFehler(status, code, text); };
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
const rund2 = (x) => Math.round(x * 100) / 100;

const waehlbar = (a) => !NICHT_WAEHLBAR.has(a.typ);
const mitLeergut = (a) => a.typ === 'F' || a.typ === 'P';

/** Lagerorte zur Auswahl, das Standard-Lager als Vorschlag. */
function ortAuswahl(orte, standardLagerId) {
  const lagerorte = orte.filter((o) => o.aktiv && ORT_ARTEN.has(o.art)).map((o) => ({ id: o.id, name: o.name, gezaehlt: Boolean(o.gezaehlt_am) }));
  const vorschlag = lagerorte.find((o) => String(o.id) === String(standardLagerId || ''));
  return { lagerorte, vorschlagId: vorschlag ? vorschlag.id : null };
}

function menge(wert, was, name) {
  if (wert == null || wert === '') return 0;
  const n = Number(wert);
  if (!Number.isFinite(n) || n < 0 || n > MAX_MENGE) fehler('menge_ungueltig', `${was} bei „${name}“: bitte eine Zahl von 0 bis ${MAX_MENGE}`);
  return rund2(n);
}

/** Form der Eingabe prüfen, noch ohne Artikel, Kunde und Bestellung. */
function kopf(body) {
  const b = body || {};
  if (!UUID.test(b.vorgang || '')) fehler('ungueltig', 'vorgang fehlt');
  if (b.art !== 'LS' && b.art !== 'BV') fehler('ungueltig', 'Bitte Lieferschein oder Barverkauf wählen');
  if (!Array.isArray(b.positionen) || !b.positionen.length) fehler('keine_positionen', 'Bitte mindestens einen Artikel erfassen');
  if (b.bestellId != null && !UUID.test(b.bestellId)) fehler('ungueltig', 'bestellId ist ungültig');
  return {
    vorgang: b.vorgang.toLowerCase(), art: b.art, bestellId: b.bestellId || null, kundeNr: text(b.kundeNr == null ? null : String(b.kundeNr), 20),
    lagerOrtId: Number(b.lagerOrtId) || null, empfaenger: text(b.empfaenger, 120), positionen: b.positionen,
  };
}

/** Eingabe als vergleichbarer Text: erkennt, ob ein wiederholter Vorgang noch dieselben Angaben hat. k: aus kopf() */
function eingabeText(k) {
  const pos = k.positionen.map((p) => [String(p?.artikelNr ?? '').trim(), Number(p?.geliefert) || 0, Number(p?.leergut) || 0]).sort((a, b) => a[0].localeCompare(b[0]));
  return JSON.stringify([k.art, k.bestellId, k.bestellId ? null : k.kundeNr, k.lagerOrtId, k.empfaenger, pos]);
}

/** Vorschlag für eine bestellte Position, Leergut wie in der App: laut Bestellung, sonst Tausch 1:1. Der Shop schreibt Leergut auch an Zubehör. */
const leergutVorschlag = (a, x) => (!mitLeergut(a) ? 0 : a.typ === 'F' ? x.leergut ?? x.soll : x.leergut ?? 0);

/** Positionen der Bestellung je Artikel zusammengefasst: Map(artikelNr → { soll, leergut }); leergut null = nicht angegeben. */
function bestelltJeArtikel(positionen = []) {
  const m = new Map();
  for (const p of positionen) {
    const x = m.get(p.artikelNr) || { soll: 0, leergut: null };
    x.soll += Number(p.soll) || 0;
    if (p.leergut != null) x.leergut = (x.leergut || 0) + Number(p.leergut);
    m.set(p.artikelNr, x);
  }
  return m;
}

/**
 * Positionen des Belegs.
 * eingaben: [{ artikelNr, geliefert, leergut }]; artikel: Map(artikel_nr → Zeile aus gas_artikel); bestellt: aus bestelltJeArtikel
 */
function positionen(art, eingaben, artikel, bestellt = new Map()) {
  const gesehen = new Set();
  const zeile = (nr, geliefert, leergut) => {
    const a = artikel.get(nr);
    const s = bestellt.get(nr);
    return {
      artikelNr: nr, bezeichnung: String(a.bezeichnung || nr).slice(0, 160), soll: s ? s.soll : null, sollLeergut: s && mitLeergut(a) ? s.leergut : null, geliefert, leergut,
      preisNettoCent: art === 'BV' ? Number(a.preis_netto_cent) : null, mwstSatz: art === 'BV' ? Number(a.mwst_satz) : null,
    };
  };
  const liste = eingaben.map((e) => {
    const nr = String(e?.artikelNr ?? '').trim();
    const a = artikel.get(nr);
    if (!a) fehler('artikel_unbekannt', `Artikel ${nr || '(leer)'} ist nicht im Artikelstamm`);
    const name = a.bezeichnung || nr;
    if (gesehen.has(nr)) fehler('artikel_doppelt', `„${name}“ steht doppelt auf dem Beleg`);
    gesehen.add(nr);
    if (!bestellt.has(nr)) {
      if (!waehlbar(a)) fehler('artikel_nicht_waehlbar', `„${name}“ kann nicht auf einen Beleg`);
      if (!Number(a.aktiv)) fehler('artikel_inaktiv', `„${name}“ ist im Artikelstamm nicht aktiv`);
    }
    const geliefert = menge(e.geliefert, 'Menge', name), leergut = menge(e.leergut, 'Leergut', name);
    if (leergut && !mitLeergut(a)) fehler('kein_leergut', `Bei „${name}“ gibt es kein Leergut`);
    if (art === 'BV' && geliefert && (a.preis_netto_cent == null || a.mwst_satz == null)) {
      fehler('preis_fehlt', `„${name}“ hat keinen Preis oder keine MwSt. im Artikelstamm und kann nicht bar verkauft werden`, 422);
    }
    return zeile(nr, geliefert, leergut);
  });
  if (!liste.some((p) => p.geliefert > 0 || p.leergut > 0)) fehler('keine_positionen', 'Alle Mengen sind 0');
  if (art === 'BV' && !liste.some((p) => p.geliefert > 0)) fehler('keine_positionen', 'Ein Barverkauf braucht mindestens einen verkauften Artikel');
  for (const nr of bestellt.keys()) {
    if (gesehen.has(nr)) continue;
    if (!artikel.has(nr)) fehler('artikel_unbekannt', `Artikel ${nr} aus der Bestellung ist nicht im Artikelstamm`, 422);
    liste.push(zeile(nr, 0, 0));
  }
  // Position ohne Menge braucht am Barverkauf keinen Preis (Number(null) wäre sonst 0)
  return liste.map((p) => (artikel.get(p.artikelNr).preis_netto_cent == null ? { ...p, preisNettoCent: null, mwstSatz: null } : p));
}

/** Summen eines Barverkaufs, gerechnet wie in der App und in der Sammelmail. */
const summenAus = (liste) => summen(liste.map((p) => ({ geliefert: p.geliefert, preis_netto_cent: p.preisNettoCent, mwst_satz: p.mwstSatz })));

module.exports = { kopf, positionen, bestelltJeArtikel, ortAuswahl, summenAus, waehlbar, mitLeergut, eingabeText, leergutVorschlag, UUID };
