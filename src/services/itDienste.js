'use strict';
// Erreichbarkeit unserer Dienste (#677): je Dienst ein GET, mehr nicht. Ergebnis wird eine Minute gemerkt.
const ursprung = (url) => { try { return new URL(url).origin; } catch { return ''; } };

function liste() {
  const anmeldung = ursprung(process.env.OIDC_ISSUER || '');
  const shop = ursprung(process.env.SW_API_URL || '');
  return [
    { id: 'website',     name: 'Website',     url: 'https://randl.group/' },
    { id: 'gasshop',     name: 'Gasshop',     url: 'https://shop.randl.group/' },
    shop && { id: 'shopware', name: 'Shopware', url: `${shop}/` },
    { id: 'nextcloud',   name: 'Nextcloud',   url: 'https://cloud.randlweb.de/status.php', version: d => d?.versionstring },
    { id: 'bookstack',   name: 'BookStack',   url: 'https://docs.randlweb.de/' },
    { id: 'openproject', name: 'OpenProject', url: 'https://projects.randlweb.de/' },
    anmeldung && { id: 'authentik', name: 'Anmeldung (Authentik)', url: `${anmeldung}/-/health/live/` },
  ].filter(Boolean);
}

/** Ein Dienst gilt als erreichbar, wenn er antwortet und keinen Serverfehler meldet (Anmeldeseiten mit 401/403 zählen als erreichbar). */
async function pruefeDienst(d, holen = fetch) {
  const start = Date.now();
  const host = new URL(d.url).host;
  try {
    const r = await holen(d.url, { redirect: 'follow', headers: { Accept: 'text/html,application/json' }, signal: AbortSignal.timeout(6000) });
    const ok = r.status < 500 && r.status !== 404;
    let version = null;
    if (ok && d.version) { try { version = d.version(await r.json()) || null; } catch { /* keine Versionsangabe */ } }
    return { id: d.id, name: d.name, host, ok, version, ms: Date.now() - start, fehler: ok ? null : `HTTP ${r.status}` };
  } catch (e) {
    const fehler = e.name === 'TimeoutError' ? 'antwortet nicht' : (e.cause?.code || 'nicht erreichbar');
    return { id: d.id, name: d.name, host, ok: false, version: null, ms: Date.now() - start, fehler };
  }
}

let stand = null;
async function status({ frisch = false } = {}) {
  if (!frisch && stand && Date.now() - stand.zeit < 60000) return stand.daten;
  const daten = await Promise.all(liste().map(d => pruefeDienst(d)));
  stand = { zeit: Date.now(), daten };
  return daten;
}

module.exports = { status, pruefeDienst, liste };
