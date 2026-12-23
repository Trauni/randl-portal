// Warenwirtschaft (#682): Filter für Bestände und Bestellvorschlag, dieselbe Auswahl geht ins PDF. Reine Funktionen.

/** Unter dem Mindestbestand? stufe kommt aus dem Warnlauf, der Vergleich gilt auch, bevor er gelaufen ist. */
export const unterMindest = (z) => z.stufe === 'mindest' || (z.mindest != null && z.verfuegbar < z.mindest);

export const BESTAND_FILTER = [
  { id: 'bestand', label: 'Mit Bestand', passt: (z) => !!(z.voll || z.leer || z.stueck || z.defekt || z.reserviert) },
  { id: 'mindest', label: 'Mit Mindestbestand (auch 0)', passt: (z) => z.mindest != null },
  { id: 'nachbestellen', label: 'Unter Mindestbestand', passt: unterMindest },
  { id: 'alle', label: 'Alle Artikel (auch 0)', passt: () => true },
];

export const VORSCHLAG_FILTER = [
  { id: 'fehlt', label: 'Was fehlt', passt: (z, menge) => z.fehlt > 0 || Number(menge) > 0 },
  { id: 'mindest', label: 'Mit Mindestbestand', passt: (z) => z.mindest != null },
  { id: 'alle', label: 'Alle Artikel', passt: () => true },
];

const enthaelt = (nr, bezeichnung, suche) => {
  const q = suche.trim().toLowerCase();
  return !q || `${nr} ${bezeichnung || ''}`.toLowerCase().includes(q);
};

export function filtereBestand(zeilen, { filter = 'bestand', suche = '' } = {}) {
  const f = BESTAND_FILTER.find((x) => x.id === filter) || BESTAND_FILTER[0];
  return zeilen.filter((z) => f.passt(z) && enthaelt(z.artikel_nr, z.bezeichnung, suche));
}

export function filtereVorschlag(zeilen, { filter = 'fehlt', suche = '', mengen = {} } = {}) {
  const f = VORSCHLAG_FILTER.find((x) => x.id === filter) || VORSCHLAG_FILTER[0];
  return zeilen.filter((z) => f.passt(z, mengen[z.artikelId]) && enthaelt(z.artikelNr, z.bezeichnung, suche));
}
