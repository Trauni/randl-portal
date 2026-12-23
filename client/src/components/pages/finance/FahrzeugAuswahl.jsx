// #727: Fahrzeug einer Tour oder Vorlage auswählen statt frei eintippen. Zur Wahl stehen die aktiven Lagerorte der Art „Fahrzeug“
// (GET /api/fahrer-touren/fahrzeuge). Alte Freitexte bleiben als eigene Zeile sichtbar.

// Vergleich wie im Abgleich der Warenwirtschaft: „RO-DR 101“ = „ro dr101“
const schluessel = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9ÄÖÜ]/g, '');

/** Fahrzeug aus der Liste zu einem Text, sonst null (alter Freitext oder deaktiviert). */
export const fahrzeugZu = (fahrzeuge, text) => (schluessel(text) && fahrzeuge.find((f) => schluessel(f.fahrzeug) === schluessel(text))) || null;

/** fahrzeuge = null, solange die Liste noch lädt. */
export default function FahrzeugAuswahl({ fahrzeuge, wert, onWahl, leer = 'keins', ...rest }) {
  const treffer = fahrzeugZu(fahrzeuge || [], wert);
  return (
    <select className="form-select" value={treffer ? treffer.fahrzeug : wert || ''} onChange={(e) => onWahl(e.target.value)} {...rest}>
      <option value="">{leer}</option>
      {wert && !treffer && <option value={wert}>{wert}{fahrzeuge ? ' (kein Lagerort)' : ''}</option>}
      {(fahrzeuge || []).map((f) => (
        <option key={f.id} value={f.fahrzeug || `ohne-${f.id}`} disabled={!f.fahrzeug}>
          {f.fahrzeug ? (schluessel(f.name).includes(schluessel(f.fahrzeug)) ? f.name : `${f.fahrzeug} · ${f.name}`) : `${f.name} (Fahrzeugtext fehlt)`}
        </option>
      ))}
    </select>
  );
}
