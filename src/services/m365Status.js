'use strict';
// Zustand von Microsoft 365 für die IT-Übersicht (#678), nur lesend über Microsoft Graph.
// Zugang: App-Registrierung in Entra mit den Anwendungsrechten ServiceHealth.Read.All, ServiceMessage.Read.All,
// Organization.Read.All und Reports.Read.All; ihre Daten stehen in .env: M365_TENANT_ID, M365_CLIENT_ID, M365_CLIENT_SECRET.
// Jeder Teil wird einzeln geholt: fehlt ein Recht, fällt nur dieser Teil aus.
const GRAPH = 'https://graph.microsoft.com/v1.0';

const env = k => (process.env[k] || '').trim();
const eingerichtet = () => !!(env('M365_TENANT_ID') && env('M365_CLIENT_ID') && env('M365_CLIENT_SECRET'));

// Die geläufigen Pläne mit lesbarem Namen; alles andere erscheint mit der Kennung von Microsoft.
const PLAENE = {
  O365_BUSINESS_ESSENTIALS: 'Business Basic', O365_BUSINESS_PREMIUM: 'Business Standard', SPB: 'Business Premium',
  O365_BUSINESS: 'Apps for Business', EXCHANGESTANDARD: 'Exchange Online (Plan 1)', EXCHANGEENTERPRISE: 'Exchange Online (Plan 2)',
  STANDARDPACK: 'Office 365 E1', ENTERPRISEPACK: 'Office 365 E3', SPE_E3: 'Microsoft 365 E3',
  TEAMS_ESSENTIALS: 'Teams Essentials', Microsoft_Teams_Premium: 'Teams Premium', POWER_BI_PRO: 'Power BI Pro',
  AAD_PREMIUM: 'Entra ID P1', AAD_PREMIUM_P2: 'Entra ID P2', INTUNE_A: 'Intune', VISIOCLIENT: 'Visio (Plan 2)', PROJECTPROFESSIONAL: 'Project (Plan 3)',
};
const DIENST_ZUSTAND = {
  serviceOperational: null, serviceRestored: null, falsePositive: null, postIncidentReviewPublished: null,
  serviceInterruption: ['err', 'ausgefallen'], serviceDegradation: ['warn', 'eingeschränkt'], extendedRecovery: ['warn', 'erholt sich'],
  investigating: ['warn', 'wird untersucht'], restoringService: ['warn', 'wird wiederhergestellt'], verifyingService: ['warn', 'wird geprüft'],
  investigationSuspended: ['warn', 'Untersuchung pausiert'], confirmed: ['warn', 'Störung bestätigt'], reported: ['warn', 'Störung gemeldet'],
  resolved: null, mitigated: null, mitigatedExternal: null, resolvedExternal: null,
};

/** Dienste, die nicht normal laufen, mit dem Titel der offenen Meldung dazu. */
function stoerungen(overviews, issues) {
  const offen = (issues || []).filter(i => i && i.isResolved === false);
  const liste = [];
  for (const d of overviews || []) {
    const z = d.status in DIENST_ZUSTAND ? DIENST_ZUSTAND[d.status] : ['warn', String(d.status || 'unbekannt')];
    if (!z) continue;
    const meldung = offen.filter(i => i.service === d.service).sort((a, b) => String(b.startDateTime).localeCompare(String(a.startDateTime)))[0];
    liste.push({ dienst: d.service, ton: z[0], zustand: z[1], titel: meldung?.title || '', seit: meldung?.startDateTime || null, kennung: meldung?.id || '' });
  }
  return liste.sort((a, b) => (a.ton === 'err' ? 0 : 1) - (b.ton === 'err' ? 0 : 1));
}

/** Bezahlte Pläne mit Stückzahl. Kostenlose Pläne mit riesigem Kontingent (10.000 und mehr) bleiben draußen. */
function lizenzen(skus) {
  return (skus || [])
    .filter(s => s?.prepaidUnits && (s.prepaidUnits.enabled > 0 || s.prepaidUnits.warning > 0 || s.prepaidUnits.suspended > 0) && s.prepaidUnits.enabled < 10000)
    .map(s => {
      const gesamt = s.prepaidUnits.enabled + (s.prepaidUnits.warning || 0);
      return {
        plan: PLAENE[s.skuPartNumber] || s.skuPartNumber,
        vergeben: s.consumedUnits || 0,
        gesamt,
        frei: gesamt - (s.consumedUnits || 0),
        laeuft_aus: (s.prepaidUnits.warning || 0) > 0 || (s.prepaidUnits.suspended || 0) > 0 || (s.capabilityStatus && s.capabilityStatus !== 'Enabled'),
      };
    })
    .sort((a, b) => b.gesamt - a.gesamt);
}

/** Zerlegt eine CSV-Zeile mit Anführungszeichen. */
function csvZeile(zeile) {
  const felder = []; let feld = '', inText = false;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i];
    if (inText) { if (c === '"' && zeile[i + 1] === '"') { feld += '"'; i++; } else if (c === '"') inText = false; else feld += c; }
    else if (c === '"') inText = true;
    else if (c === ',') { felder.push(feld); feld = ''; }
    else feld += c;
  }
  felder.push(feld);
  return felder;
}

/**
 * Postfächer aus dem Bericht „Mailbox Usage Detail“ (CSV). Voll = Anteil an der Grenze, ab der nicht mehr gesendet werden kann.
 * Hat Microsoft die Namen anonymisiert (32 Hex-Zeichen), kommt name: null zurück.
 */
function postfaecher(csv) {
  const zeilen = String(csv || '').replace(/^﻿/, '').split(/\r?\n/).filter(z => z.trim());
  if (zeilen.length < 2) return { anzahl: 0, voll: [], anonym: false, stand: null };
  const kopf = csvZeile(zeilen[0]).map(k => k.trim());
  const spalte = name => kopf.indexOf(name);
  const iName = spalte('Display Name'), iUpn = spalte('User Principal Name'), iWeg = spalte('Is Deleted');
  const iBelegt = spalte('Storage Used (Byte)'), iGrenze = spalte('Prohibit Send Quota (Byte)'), iStand = spalte('Report Refresh Date');
  if (iBelegt < 0 || iGrenze < 0) throw new Error('Bericht hat ein unbekanntes Format');
  const alle = [];
  let anonym = false, stand = null;
  for (const z of zeilen.slice(1)) {
    const f = csvZeile(z);
    if (iWeg >= 0 && /^true$/i.test(f[iWeg] || '')) continue;
    const belegt = Number(f[iBelegt]) || 0, grenze = Number(f[iGrenze]) || 0;
    const roh = (iName >= 0 && f[iName]) || (iUpn >= 0 && f[iUpn]) || '';
    const versteckt = /^[0-9A-F]{32}$/i.test(roh);
    if (versteckt) anonym = true;
    if (iStand >= 0 && f[iStand]) stand = f[iStand];
    alle.push({ name: versteckt ? null : roh, belegt, grenze, pct: grenze > 0 ? Math.round(belegt / grenze * 100) : 0 });
  }
  return { anzahl: alle.length, voll: alle.filter(p => p.pct >= 90).sort((a, b) => b.pct - a.pct), anonym, stand };
}

/** Ankündigungen aus dem Nachrichtencenter: neue der letzten 14 Tage und solche, bei denen bis zu einem Datum gehandelt werden muss. */
function ankuendigungen(messages, jetzt = Date.now()) {
  const liste = messages || [];
  const neu = liste.filter(m => jetzt - Date.parse(m.lastModifiedDateTime || m.startDateTime || 0) < 14 * 86400000).length;
  const handeln = liste
    .filter(m => m.actionRequiredByDateTime && Date.parse(m.actionRequiredByDateTime) > jetzt)
    .map(m => ({ kennung: m.id, titel: m.title, bis: m.actionRequiredByDateTime, dienste: m.services || [] }))
    .sort((a, b) => a.bis.localeCompare(b.bis));
  return { neu, handeln };
}

let token = null;
async function anmelden(holen) {
  if (token && token.bis > Date.now() + 60000) return token.wert;
  const r = await holen(`https://login.microsoftonline.com/${encodeURIComponent(env('M365_TENANT_ID'))}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env('M365_CLIENT_ID'), client_secret: env('M365_CLIENT_SECRET'), scope: 'https://graph.microsoft.com/.default' }).toString(),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) {
    let grund = '';
    try { grund = (await r.json()).error || ''; } catch { /* keine Angabe */ }
    throw new Error(grund === 'invalid_client' ? 'Anmeldung abgelehnt: Schlüssel falsch oder abgelaufen' : `Anmeldung bei Microsoft fehlgeschlagen (${grund || 'HTTP ' + r.status})`);
  }
  const d = await r.json();
  token = { wert: d.access_token, bis: Date.now() + (Number(d.expires_in) || 3000) * 1000 };
  return token.wert;
}

async function graph(holen, pfad, recht) {
  const t = await anmelden(holen);
  const r = await holen(pfad.startsWith('http') ? pfad : GRAPH + pfad, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (r.status === 403) throw new Error(`Recht „${recht}“ fehlt oder die Zustimmung des Administrators`);
  if (r.status === 401) { token = null; throw new Error('Anmeldung abgelaufen, bitte neu prüfen'); }
  if (!r.ok) throw new Error(`Microsoft antwortet mit HTTP ${r.status}`);
  return r;
}
/** Liest eine Liste und folgt bis zu fünf Folgeseiten. */
async function graphListe(holen, pfad, recht) {
  const alle = [];
  let ziel = pfad;
  for (let seite = 0; ziel && seite < 6; seite++) {
    const d = await (await graph(holen, ziel, recht)).json();
    alle.push(...(d.value || []));
    ziel = d['@odata.nextLink'] || null;
  }
  return alle;
}

const versuch = async (fn) => { try { return { daten: await fn() }; } catch (e) { return { fehler: e.name === 'TimeoutError' ? 'Microsoft antwortet nicht' : e.message }; } };

const ALTER_MS = 15 * 60 * 1000;
let stand = null;

/** Stand von Microsoft 365, höchstens alle 15 Minuten neu. frisch=true erzwingt eine neue Abfrage. */
async function status({ frisch = false, holen = fetch } = {}) {
  if (!eingerichtet()) return { eingerichtet: false };
  if (!frisch && stand && Date.now() - stand.zeit < ALTER_MS) return stand.daten;
  let daten;
  try {
    await anmelden(holen);
    const [dienste, meldungen, plaene, bericht] = await Promise.all([
      versuch(async () => {
        const [o, i] = await Promise.all([
          graphListe(holen, '/admin/serviceAnnouncement/healthOverviews', 'ServiceHealth.Read.All'),
          graphListe(holen, '/admin/serviceAnnouncement/issues?$top=100', 'ServiceHealth.Read.All').catch(() => []),
        ]);
        return { geprueft: o.length, stoerungen: stoerungen(o, i) };
      }),
      versuch(async () => ankuendigungen(await graphListe(holen, '/admin/serviceAnnouncement/messages?$top=100', 'ServiceMessage.Read.All'))),
      versuch(async () => lizenzen(await graphListe(holen, '/subscribedSkus', 'Organization.Read.All'))),
      versuch(async () => postfaecher(await (await graph(holen, "/reports/getMailboxUsageDetail(period='D7')", 'Reports.Read.All')).text())),
    ]);
    daten = { eingerichtet: true, erreichbar: true, geprueft_am: new Date().toISOString(), dienste, meldungen, lizenzen: plaene, postfaecher: bericht };
  } catch (e) {
    const text = e.name === 'TimeoutError' ? 'Microsoft antwortet nicht (Zeitüberschreitung)' : (e.cause?.code ? `Microsoft nicht erreichbar (${e.cause.code})` : e.message);
    daten = { eingerichtet: true, erreichbar: false, geprueft_am: new Date().toISOString(), fehler: text };
  }
  stand = { zeit: Date.now(), daten };
  return daten;
}

module.exports = { status, eingerichtet, stoerungen, lizenzen, postfaecher, ankuendigungen, csvZeile, _zuruecksetzen: () => { token = null; stand = null; } };
