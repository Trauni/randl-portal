/**
 * Fahrzeug der Tour (#727): Auswahl aus den Lagerorten und Warnungen beim Nachtragen. Reine Funktionen ohne Datenbank.
 *
 * fahrer_tour.fahrzeug bleibt Text (so liest ihn auch die Fahrer-App). Neu eingetragen wird immer der Text des Lagerorts
 * („Fahrzeug wie in der Tour“), damit der Abgleich der Warenwirtschaft das Fahrzeug findet.
 */
const { hatBestand } = require('./wawiRegeln');
const { fahrzeugSchluessel, kontextAus } = require('./wawiAbgleichRegeln');
const { ladebasisOrte, nachStartGezaehlt, orteVonTour } = require('./wawiTourRegeln');

const fahrzeugeAus = (orte) => orte.filter((o) => o.art === 'fahrzeug' && o.aktiv);

/** Auswahlliste: aktive Fahrzeuge. Ohne Text (fahrzeug = null) ist ein Lagerort sichtbar, aber nicht wählbar. */
const fahrzeugAuswahl = (orte) => fahrzeugeAus(orte).map((o) => ({ id: o.id, name: o.name, fahrzeug: String(o.fahrzeug || '').trim() || null }));

/** Aktiver Lagerort zu einem Fahrzeugtext, verglichen wie im Abgleich („RO-DR 101“ = „ro dr101“), sonst null. */
function fahrzeugOrt(orte, text) {
  const k = fahrzeugSchluessel(text);
  return (k && fahrzeugeAus(orte).find((o) => fahrzeugSchluessel(o.fahrzeug) === k)) || null;
}

const zeit = (v) => new Date(v).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Was ist zu bedenken, wenn das Fahrzeug erst nach dem Start eingetragen wird? Der Abgleich bucht dann die Ladung nach.
 * Lagerorte und Hinderungsgründe kommen aus dem Abgleich selbst, damit die Warnung zu dem passt, was er wirklich bucht.
 * tour: { gestartet_am, datum, ladebasis_id }, fahrzeug: Text, der eingetragen werden soll, orte: alle Lagerorte
 * @returns {string[]} leer = unbedenklich
 */
function nachtragWarnungen(tour, fahrzeug, orte) {
  const kontext = { ...kontextAus(orte), ladebasisOrte: ladebasisOrte(orte) };
  const fz = kontext.fahrzeugOrte.get(fahrzeugSchluessel(fahrzeug));
  // Dann bucht abgleichTour() die ganze Tour nicht, auch nicht an der Ladebasis: Doppelt abziehen kann hier nichts.
  if (nachStartGezaehlt(fz, tour)) {
    return [`${fz.name} wurde am ${zeit(fz.gezaehlt_am)} gezählt, also nach dem Tourstart. Der Abgleich bucht die Ladung dieser Tour deshalb nicht nach.`];
  }
  const warnungen = [];
  const { grund } = orteVonTour({ ...tour, fahrzeug }, kontext);
  if (grund) warnungen.push(`${grund}. Solange das so ist, bucht der Abgleich die Ladung dieser Tour nicht nach.`);
  const basis = kontext.ladebasisOrte.get(Number(tour.ladebasis_id));
  if (basis && hatBestand(basis) && nachStartGezaehlt(basis, tour)) {
    warnungen.push(`${basis.name} wurde am ${zeit(basis.gezaehlt_am)} gezählt, also nach dem Tourstart. Die Ladung fehlte bei der Zählung schon und kann dort jetzt doppelt abgezogen werden.`);
  }
  return warnungen;
}

module.exports = { fahrzeugAuswahl, fahrzeugOrt, nachtragWarnungen };
