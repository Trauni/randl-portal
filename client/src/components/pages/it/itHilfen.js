// Kleine Helfer für die IT-Seiten (#677).
export function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b >= 1073741824) return (b / 1073741824).toFixed(1).replace('.', ',') + ' GB';
  if (b >= 1048576)    return Math.round(b / 1048576) + ' MB';
  if (b >= 1024)       return Math.round(b / 1024) + ' KB';
  return b + ' B';
}

export const fmtZeit = iso => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Berlin' }) : '–');
export const fmtTag = iso => (iso ? new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }) : '–');

/** „vor 5 Stunden“, „vor 3 Tagen“ aus einer Stundenzahl. */
export function vorStunden(h) {
  if (h === null || h === undefined) return 'keine Datei gefunden';
  if (h < 1) return 'vor weniger als einer Stunde';
  if (h < 48) return `vor ${Math.round(h)} Stunden`;
  return `vor ${Math.round(h / 24)} Tagen`;
}

export function laufzeit(sekunden) {
  const s = Number(sekunden) || 0;
  const t = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  return t > 0 ? `${t} ${t === 1 ? 'Tag' : 'Tage'}, ${h} Std.` : `${h} Std., ${Math.floor((s % 3600) / 60)} Min.`;
}

/** Holt JSON und wirft bei Fehlern eine lesbare Meldung. */
export async function holen(url, opt) {
  const r = await fetch(url, opt);
  let d = null;
  try { d = await r.json(); } catch { /* keine JSON-Antwort */ }
  if (!r.ok || d?.ok === false) throw new Error(d?.error || `Fehler ${r.status}`);
  return d;
}
