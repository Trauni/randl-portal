/**
 * Warenwirtschaft (#682): Lieferanten und Bestellvorschlag, Rechenregeln ohne Datenbank.
 *
 * Entscheidungen Klaus (14.12.2026):
 *   - Lieferanten kommen aus Lexware (Kontakte mit Rolle Lieferant), das Portal liest nur.
 *   - Ein Hauptlieferant je Artikel (gas_artikel.lieferant_id).
 *   - Bestand für den Vorschlag: alle eigenen Lager zusammen (Lager, Außenlager, Fahrzeuge), nicht je Ort.
 *   - Vorschlag = auffüllen bis Mindest; die Menge ist je Zeile änderbar (z. B. eine ganze Palette).
 *   - Das Portal verschickt keine Bestellung.
 */
const { fuehrtBestand, hatBestand, WawiFehler } = require('./wawiRegeln');
const { schwelleFuer } = require('./wawiWarnRegeln');

const runde = (n) => Math.round(n * 100) / 100;

/** Lexware-Kontakt → Zeile für die Tabelle lieferant. */
function lieferantAusKontakt(c) {
  const person = [c?.person?.firstName, c?.person?.lastName].filter(Boolean).join(' ');
  const name = String(c?.company?.name || person || '').trim();
  const nummer = c?.roles?.vendor?.number;
  return {
    lexware_id: String(c?.id || ''),
    nummer: nummer == null ? null : String(nummer),
    name: (name || '(ohne Namen)').slice(0, 200),
    aktiv: c?.archived ? 0 : 1,
  };
}

/** Artikel, deren Bestand zählt: aktiv, führt Bestand. Basis-Zustand wie bei den Warnungen. */
const zustandVon = (a) => (a.typ === 'F' ? 'voll' : a.typ === 'P' ? 'leer' : 'stueck');

/**
 * Bestellvorschlag für einen Lieferanten.
 * artikel: Stammzeilen (id, artikel_nr, bezeichnung, typ, gruppe_id, aktiv, bestand_fuehren, lieferant_id)
 * orte: Lagerorte; bestand: Map('ortId|artikelId' → { voll, leer, stueck }); reserviert: Map('ortId|artikelId' → Menge)
 * schwellen: { einzel, gruppe, gruppen } wie in wawiWarnRegeln
 * @returns { zeilen: [{ artikelId, artikelNr, bezeichnung, verfuegbar, mindest, fehlt, vorschlag }], ungezaehlt: [Ortsnamen] }
 *   zeilen: alle Artikel des Lieferanten, die Bestand führen; fehlt > 0 zuerst
 */
function bestellVorschlag({ lieferantId, artikel, orte, bestand, reserviert, schwellen }) {
  const id = Number(lieferantId);
  if (!Number.isInteger(id) || id <= 0) throw new WawiFehler('Lieferant fehlt');
  const eigene = orte.filter((o) => o.aktiv && hatBestand(o));
  const gezaehlt = eigene.filter((o) => o.gezaehlt_am);
  const zeilen = [];
  for (const a of artikel) {
    if (Number(a.lieferant_id) !== id || !a.aktiv || !fuehrtBestand(a)) continue;
    const z = zustandVon(a);
    let verfuegbar = 0;
    for (const o of gezaehlt) {
      const k = `${o.id}|${a.id}`;
      verfuegbar += Number((bestand.get(k) || {})[z] || 0) - Number(reserviert.get(k) || 0);
    }
    let mindest = null;
    for (const o of eigene) {
      const s = schwelleFuer(a, o.id, schwellen);
      if (s?.mindest != null) mindest = (mindest || 0) + s.mindest;
    }
    verfuegbar = runde(verfuegbar);
    const fehlt = mindest != null && verfuegbar < mindest ? runde(mindest - verfuegbar) : 0;
    zeilen.push({ artikelId: a.id, artikelNr: a.artikel_nr, bezeichnung: a.bezeichnung, verfuegbar, mindest, fehlt, vorschlag: Math.ceil(fehlt) });
  }
  zeilen.sort((x, y) => (y.fehlt > 0) - (x.fehlt > 0) || x.artikelNr.localeCompare(y.artikelNr));
  return { zeilen, ungezaehlt: eigene.filter((o) => !o.gezaehlt_am).map((o) => o.name) };
}

/**
 * Darf ein Lagerort gelöscht werden?
 * zahlen: { buchungen, inventuren, reservierungen, schwellen, standardLager } ; nach: Zielort für die Schwellen oder null
 * @returns null (ja) oder Fehlertext
 */
function loeschHindernis(ort, zahlen, nach) {
  if (!ort) return 'Lagerort nicht gefunden';
  if (ort.art === 'zaehler') return `${ort.name} ist ein Zähler und bleibt`;
  if (zahlen.buchungen > 0) return `${ort.name} hat ${zahlen.buchungen} Buchungen und lässt sich nur deaktivieren, damit das Journal stimmt`;
  if (zahlen.inventuren > 0) return `${ort.name} hat Inventuren und lässt sich nur deaktivieren`;
  if (zahlen.reservierungen > 0) return `${ort.name} hat Reservierungen und lässt sich nur deaktivieren`;
  if (zahlen.belege > 0) return `${ort.name} steht auf ${zahlen.belege} Belegen vom PC und lässt sich nur deaktivieren`;
  if (zahlen.standardLager) return `${ort.name} ist das Standard-Lager; zuerst unter Schalter ein anderes wählen`;
  if (zahlen.schwellen > 0 && !nach) return `${ort.name} hat ${zahlen.schwellen} Mindestbestände: Lager wählen, auf das sie umziehen, oder „verwerfen“`;
  if (nach && nach !== 'verwerfen') {
    if (nach.id === ort.id) return 'Ziel ist derselbe Lagerort';
    if (!nach.aktiv || !hatBestand(nach)) return `${nach.name} ist kein aktives Lager`;
  }
  return null;
}

module.exports = { lieferantAusKontakt, bestellVorschlag, loeschHindernis };
