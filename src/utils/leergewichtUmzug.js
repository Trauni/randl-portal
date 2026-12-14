/**
 * Plan für scripts/leergewicht-an-flasche-682.js (reine Funktion, ohne DB).
 *
 * 1. Typ der Flaschen: Wer als Pfandflasche verknüpft ist, sollte Typ P sein, wer als Kaufflasche verknüpft ist, Typ S.
 *    Eine Kaufflasche mit Typ F zählt sonst als Füllung (Pflegeliste, Leergewicht, Bestand voll statt Stück).
 *    Vorschlag: Kaufflasche → S. Pfand mit falschem Typ nur melden (aendere() erlaubt dort nur P, das prüft der Stamm schon).
 * 2. Leergewicht an Füllungen: an die verknüpfte Flasche übertragen, wenn die noch keins hat und alle Füllungen dieser
 *    Flasche denselben Wert haben. Danach den Wert an der Füllung leeren (er steckt dann in der Flasche).
 *    Hat die Flasche schon denselben Wert, nur die Füllung leeren. Abweichungen nur melden.
 */

const zahl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * @param {object[]} artikel  Zeilen aus gas_artikel (artikel_nr, bezeichnung, typ, aktiv, leergewicht_kg, pfand_artikel_nr, kaufflasche_artikel_nr)
 * @returns {{ typNachS: object[], typMelden: object[], flascheSetzen: object[], fuellungLeeren: object[], melden: string[] }}
 */
function planeUmzug(artikel) {
  const nachNr = new Map(artikel.map((a) => [a.artikel_nr, a]));
  const typNachS = [];
  const typMelden = [];
  const gesehen = new Set();
  for (const a of artikel) {
    for (const [feld, soll] of [['kaufflasche_artikel_nr', 'S'], ['pfand_artikel_nr', 'P']]) {
      const f = nachNr.get(a[feld]);
      if (!f || f.typ === soll || gesehen.has(`${f.artikel_nr}:${soll}`)) continue;
      gesehen.add(`${f.artikel_nr}:${soll}`);
      const zeile = { artikel_nr: f.artikel_nr, bezeichnung: f.bezeichnung, typ: f.typ, soll, von: a.artikel_nr };
      (soll === 'S' && f.typ !== 'P' ? typNachS : typMelden).push(zeile);
    }
  }

  // Füllungen mit eigenem Leergewicht je Flasche sammeln
  const jeFlasche = new Map();
  const melden = [];
  for (const a of artikel) {
    if (a.typ !== 'F' || zahl(a.leergewicht_kg) == null) continue;
    const nr = a.pfand_artikel_nr || a.kaufflasche_artikel_nr;
    if (!nr || !nachNr.has(nr)) { melden.push(`${a.artikel_nr} ${a.bezeichnung}: ${zahl(a.leergewicht_kg)} kg, aber keine Flasche verknüpft – bleibt`); continue; }
    if (!jeFlasche.has(nr)) jeFlasche.set(nr, []);
    jeFlasche.get(nr).push(a);
  }

  const flascheSetzen = [];
  const fuellungLeeren = [];
  for (const [nr, fuellungen] of jeFlasche) {
    const f = nachNr.get(nr);
    const werte = [...new Set(fuellungen.map((a) => zahl(a.leergewicht_kg)))];
    const liste = fuellungen.map((a) => `${a.artikel_nr} (${zahl(a.leergewicht_kg)} kg)`).join(', ');
    const eigen = zahl(f.leergewicht_kg);
    if (eigen == null) {
      if (werte.length > 1) { melden.push(`${nr} ${f.bezeichnung}: Füllungen mit verschiedenen Werten – ${liste} – bleibt`); continue; }
      flascheSetzen.push({ artikel_nr: nr, bezeichnung: f.bezeichnung, kg: werte[0], aus: liste });
      fuellungen.forEach((a) => fuellungLeeren.push({ artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, kg: zahl(a.leergewicht_kg), flasche: nr }));
      continue;
    }
    for (const a of fuellungen) {
      if (zahl(a.leergewicht_kg) === eigen) fuellungLeeren.push({ artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, kg: eigen, flasche: nr });
      else melden.push(`${a.artikel_nr} ${a.bezeichnung}: ${zahl(a.leergewicht_kg)} kg, Flasche ${nr} hat ${eigen} kg – gilt die Flasche, Füllung bleibt`);
    }
  }
  return { typNachS, typMelden, flascheSetzen, fuellungLeeren, melden };
}

module.exports = { planeUmzug };
