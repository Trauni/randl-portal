// Fahrer-App verteilen (#666): gemeinsame Helfer für die Download-Seite und Einstellungen → App-Version.
export const datum = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–');
export const mb = (b) => `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;

export async function json(r) {
  const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Fehler ' + r.status);
  return d;
}
