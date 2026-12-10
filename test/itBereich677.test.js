'use strict';
// IT-Bereich (#677): Regeln für „Zu erledigen“, Auswertung der FroshTools-Prüfung, Dienste-Prüfung.
const test   = require('node:test');
const assert = require('node:assert');

const { aufgaben } = require('../src/services/itUebersicht');
const shopware = require('../src/services/shopwareStatus');
const { pruefeDienst } = require('../src/services/itDienste');
const { paketeAusListe } = require('../src/services/itWartung');

const gesund = () => ({
  container: [{ name: 'a', state: 'running', status: 'Up 3 days' }],
  pm2: [{ name: 'randlweb-portal', status: 'online' }],
  dienste: [{ name: 'Gasshop', ok: true }],
  wartung: {
    disk: { used_pct: 60, available: '150G' },
    sicherungen: [{ label: 'Shopware', warn: false, age_hours: 5 }, { label: 'Portal', warn: false, age_hours: 300, taeglich: false }],
    certificates: [{ label: 'randl.group', days_left: 60 }],
    container_updates: { neues_image: [], neue_version: [] },
    watchtower: { vorhanden: true, laeuft: true },
    server_pakete: { gesamt: 3, sicherheit: 0 },
    aufraeumen: { timestamp: new Date().toISOString() },
  },
  shop: {
    pruefung: { eingerichtet: true, erreichbar: true, kritisch: 0, warnungen: 0, hinweise: 2 },
    lokal: { erreichbar: true, worker: { running: true }, queue: { async: 3, low_priority: 0, failed: 0 }, scheduledOverdue: 0 },
  },
});

test('Zu erledigen: gesunder Stand ergibt eine leere Liste', () => {
  assert.deepStrictEqual(aufgaben(gesund()), []);
});

test('Zu erledigen: kritische Shop-Hinweise stehen als dringend in der Liste', () => {
  const d = gesund();
  d.shop.pruefung.kritisch = 9;
  d.shop.pruefung.warnungen = 1;
  const liste = aufgaben(d);
  assert.strictEqual(liste[0].ton, 'err');
  assert.match(liste[0].text, /Shopware: 9 kritische Hinweise/);
  assert.match(liste[1].text, /Shopware: 1 Warnung in/);
});

test('Zu erledigen: Shop-Prüfung nicht angebunden oder nicht abrufbar', () => {
  const d = gesund();
  d.shop.pruefung = { eingerichtet: false };
  assert.deepStrictEqual(aufgaben(d).map(a => a.ton), ['mute']);
  d.shop.pruefung = { eingerichtet: true, erreichbar: false, fehler: 'Anmeldung am Shop abgelehnt' };
  assert.match(aufgaben(d)[0].text, /nicht abrufbar \(Anmeldung am Shop abgelehnt\)/);
});

test('Zu erledigen: Container, Dienste, Sicherung, Zertifikat, Platte, Updates', () => {
  const d = gesund();
  d.container.push({ name: 'gas-mailer', state: 'exited', status: 'Exited (1) 2 hours ago' }, { name: 'neu', state: 'created', status: 'Created' });
  d.dienste.push({ name: 'Nextcloud', ok: false, fehler: 'HTTP 502' });
  d.wartung.sicherungen[0] = { label: 'Shopware', warn: true, age_hours: 30 };
  d.wartung.sicherungen.push({ label: 'Gasshop', warn: true, age_hours: null });
  d.wartung.certificates = [{ label: 'a.de', days_left: -1 }, { label: 'b.de', days_left: 1 }, { label: 'c.de', days_left: 19 }];
  d.wartung.disk.used_pct = 84;
  d.wartung.container_updates = { neues_image: ['nextcloud'], neue_version: [{ name: 'nextcloud' }, { name: 'bookstack' }] };
  d.wartung.watchtower.laeuft = false;
  d.wartung.server_pakete.sicherheit = 2;
  d.wartung.aufraeumen.timestamp = new Date(Date.now() - 40 * 86400000).toISOString();
  d.shop.lokal.worker.running = false;
  d.shop.lokal.scheduledOverdue = 3;
  const texte = aufgaben(d).map(a => `${a.ton}: ${a.text}`);
  for (const erwartet of [
    'err: Container gas-mailer läuft nicht (Exited (1) 2 hours ago).',
    'err: Nextcloud ist nicht erreichbar (HTTP 502).',
    'err: Sicherung Shopware ist 30 Stunden alt.',
    'err: Sicherung Gasshop: keine Datei gefunden.',
    'err: Zertifikat a.de ist abgelaufen.',
    'err: Zertifikat b.de läuft in 1 Tag ab.',
    'warn: Zertifikat c.de läuft in 19 Tagen ab.',
    'warn: Die Festplatte ist zu 84 % voll (150G frei).',
    'warn: 2 Container haben ein Update: nextcloud, bookstack.',
    'warn: Watchtower läuft nicht: Container werden nicht mehr automatisch aktualisiert.',
    'warn: 2 Sicherheitsupdates für den Server stehen aus.',
    'err: Shopware: Der Worker für die Warteschlange läuft nicht.',
    'warn: Shopware: 3 geplante Aufgaben sind überfällig.',
    'mute: Aufräumen lief zuletzt vor 40 Tagen.',
  ]) assert.ok(texte.includes(erwartet), `fehlt: ${erwartet}\n${texte.join('\n')}`);
  assert.ok(!texte.some(t => t.includes('Container neu ')), 'nur angelegte Container sind kein Fehler');
  // Dringendes zuerst
  const toene = aufgaben(d).map(a => a.ton);
  assert.deepStrictEqual(toene, [...toene].sort((a, b) => ['err', 'warn', 'mute'].indexOf(a) - ['err', 'warn', 'mute'].indexOf(b)));
});

test('Zu erledigen: fehlende Teile (Docker nicht erreichbar) lassen die Liste nicht abstürzen', () => {
  assert.deepStrictEqual(aufgaben({ container: null, pm2: null, wartung: null, shop: { lokal: null, pruefung: null }, dienste: null }), []);
});

test('FroshTools: Zusammenfassung zählt offene Punkte, bestätigte nicht', () => {
  const z = shopware.zusammenfassen({
    health: [
      { id: 'php', state: 'STATE_OK', snippet: 'PHP Version', current: '8.3', recommended: '8.3' },
      { id: 'queue', state: 'STATE_ERROR', snippet: 'Queue <b>overdue</b>', current: '30 min', recommended: '5 min' },
      { id: 'task', state: 'STATE_WARNING', snippet: 'Scheduled tasks', current: '3', recommended: '0' },
      { id: 'alt', state: 'STATE_ERROR', snippet: 'Bekannt', acknowledgement: 'ist so gewollt' },
    ],
    performance: [{ id: 'cache', state: 'STATE_INFO', snippet: 'HTTP cache' }],
    daten: null,
  });
  assert.strictEqual(z.geprueft, 5);
  assert.strictEqual(z.kritisch, 1);
  assert.strictEqual(z.warnungen, 1);
  assert.strictEqual(z.hinweise, 1);
  assert.strictEqual(z.punkte[0].text, 'Queue overdue');
  assert.strictEqual(z.punkte.at(-1).id, 'alt');
  assert.strictEqual(z.punkte.at(-1).bestaetigt, true);
});

const antwort = (status, daten) => ({ ok: status >= 200 && status < 300, status, json: async () => daten });

test('FroshTools: Abruf meldet sich an, liest nur per GET und merkt sich das Ergebnis', async () => {
  process.env.SW_API_URL = 'https://shop.example/';
  process.env.SW_API_CLIENT_ID = 'id';
  process.env.SW_API_CLIENT_SECRET = 'geheim';
  shopware._zuruecksetzen();
  const aufrufe = [];
  const holen = async (url, opt = {}) => {
    aufrufe.push(`${opt.method || 'GET'} ${url}`);
    if (url.endsWith('/api/oauth/token')) return antwort(200, { access_token: 't', expires_in: 600 });
    if (url.endsWith('/health/status')) return antwort(200, [{ id: 'x', state: 'STATE_ERROR', snippet: 'Kaputt' }]);
    if (url.endsWith('/performance/status')) return antwort(200, [{ id: 'y', state: 'STATE_WARNING', snippet: 'Langsam' }]);
    return antwort(404, {});
  };
  const p = await shopware.pruefung({ holen });
  assert.strictEqual(p.erreichbar, true);
  assert.strictEqual(p.kritisch, 1);
  assert.strictEqual(p.warnungen, 1);
  assert.deepStrictEqual(aufrufe.filter(a => !a.startsWith('GET ')), ['POST https://shop.example/api/oauth/token']);
  const vorher = aufrufe.length;
  await shopware.pruefung({ holen });
  assert.strictEqual(aufrufe.length, vorher, 'zweiter Abruf kommt aus dem Speicher');
  await shopware.pruefung({ holen, frisch: true });
  assert.ok(aufrufe.length > vorher);
});

test('FroshTools: fehlendes Recht und fehlende Zugangsdaten werden verständlich gemeldet', async () => {
  shopware._zuruecksetzen();
  const p = await shopware.pruefung({ holen: async url => url.endsWith('/token') ? antwort(200, { access_token: 't' }) : antwort(403, {}) });
  assert.strictEqual(p.erreichbar, false);
  assert.match(p.fehler, /frosh_tools:read/);
  shopware._zuruecksetzen();
  const q = await shopware.pruefung({ holen: async () => antwort(401, {}) });
  assert.match(q.fehler, /Anmeldung am Shop abgelehnt/);
  delete process.env.SW_API_CLIENT_SECRET;
  shopware._zuruecksetzen();
  assert.deepStrictEqual(await shopware.pruefung({ holen: async () => { throw new Error('darf nicht aufgerufen werden'); } }), { eingerichtet: false });
});

test('Dienste: erreichbar, Serverfehler, keine Antwort', async () => {
  const d = { id: 'nc', name: 'Nextcloud', url: 'https://cloud.example/status.php', version: x => x?.versionstring };
  const ok = await pruefeDienst(d, async () => antwort(200, { versionstring: '31.0.4' }));
  assert.deepStrictEqual([ok.ok, ok.version, ok.host], [true, '31.0.4', 'cloud.example']);
  assert.strictEqual((await pruefeDienst(d, async () => antwort(401, {}))).ok, true);
  const kaputt = await pruefeDienst(d, async () => antwort(502, {}));
  assert.deepStrictEqual([kaputt.ok, kaputt.fehler], [false, 'HTTP 502']);
  const weg = await pruefeDienst(d, async () => { const e = new Error('fetch failed'); e.cause = { code: 'ECONNREFUSED' }; throw e; });
  assert.deepStrictEqual([weg.ok, weg.fehler], [false, 'ECONNREFUSED']);
});

test('Server-Pakete: zählt Aktualisierungen und Sicherheitsupdates', () => {
  const text = 'Listing...\ncurl/jammy-updates,jammy-security 7.81.0-1ubuntu1.20 amd64 [upgradable from: 7.81.0-1ubuntu1.19]\nnano/jammy-updates 6.2-1ubuntu0.1 amd64 [upgradable from: 6.2-1]\n';
  assert.deepStrictEqual(paketeAusListe(text), { gesamt: 2, sicherheit: 1 });
  assert.deepStrictEqual(paketeAusListe('Listing...\n'), { gesamt: 0, sicherheit: 0 });
});

// ── Microsoft 365 (#678) ─────────────────────────────────────────────────────
const m365 = require('../src/services/m365Status');

test('M365: Störungen nur für Dienste, die nicht normal laufen, mit Titel der offenen Meldung', () => {
  const s = m365.stoerungen(
    [{ service: 'Exchange Online', status: 'serviceDegradation' }, { service: 'Microsoft Teams', status: 'serviceOperational' }, { service: 'SharePoint Online', status: 'serviceInterruption' }, { service: 'Planner', status: 'serviceRestored' }],
    [{ id: 'EX1', service: 'Exchange Online', title: 'Verzögerte Zustellung', isResolved: false, startDateTime: '2026-12-10T08:00:00Z' }, { id: 'EX0', service: 'Exchange Online', title: 'alt', isResolved: true, startDateTime: '2026-12-11T08:00:00Z' }]);
  assert.deepStrictEqual(s.map(x => [x.dienst, x.ton, x.zustand, x.titel]), [['SharePoint Online', 'err', 'ausgefallen', ''], ['Exchange Online', 'warn', 'eingeschränkt', 'Verzögerte Zustellung']]);
});

test('M365: Lizenzen ohne kostenlose Massenpläne, auslaufende markiert', () => {
  const l = m365.lizenzen([
    { skuPartNumber: 'O365_BUSINESS_PREMIUM', consumedUnits: 14, capabilityStatus: 'Enabled', prepaidUnits: { enabled: 15, warning: 0, suspended: 0 } },
    { skuPartNumber: 'FLOW_FREE', consumedUnits: 3, capabilityStatus: 'Enabled', prepaidUnits: { enabled: 10000, warning: 0, suspended: 0 } },
    { skuPartNumber: 'EXCHANGESTANDARD', consumedUnits: 2, capabilityStatus: 'Warning', prepaidUnits: { enabled: 0, warning: 2, suspended: 0 } },
    { skuPartNumber: 'UNBEKANNT_X', consumedUnits: 0, capabilityStatus: 'Enabled', prepaidUnits: { enabled: 0, warning: 0, suspended: 0 } },
  ]);
  assert.deepStrictEqual(l, [
    { plan: 'Business Standard', vergeben: 14, gesamt: 15, frei: 1, laeuft_aus: false },
    { plan: 'Exchange Online (Plan 1)', vergeben: 2, gesamt: 2, frei: 0, laeuft_aus: true },
  ]);
});

test('M365: Postfach-Bericht (CSV mit BOM, Anführungszeichen, gelöschte und anonymisierte Zeilen)', () => {
  const csv = '﻿Report Refresh Date,User Principal Name,Display Name,Is Deleted,Deleted Date,Created Date,Last Activity Date,Item Count,Storage Used (Byte),Issue Warning Quota (Byte),Prohibit Send Quota (Byte),Prohibit Send/Receive Quota (Byte),Report Period\r\n'
    + '2026-12-08,a@example.org,"Muster, Anna",False,,2026-01-01,2026-12-08,100,49500000000,49000000000,50000000000,53000000000,7\r\n'
    + '2026-12-08,b@example.org,Bernd Beispiel,False,,2026-01-01,2026-12-08,100,10000000000,49000000000,50000000000,53000000000,7\r\n'
    + '2026-12-08,c@example.org,Weg,True,2026-11-01,2026-01-01,,1,50000000000,49000000000,50000000000,53000000000,7\r\n'
    + '2026-12-08,0123456789ABCDEF0123456789ABCDEF,0123456789ABCDEF0123456789ABCDEF,False,,2026-01-01,2026-12-08,5,46000000000,49000000000,50000000000,53000000000,7\r\n';
  const p = m365.postfaecher(csv);
  assert.strictEqual(p.anzahl, 3);
  assert.deepStrictEqual(p.voll.map(x => [x.name, x.pct]), [['Muster, Anna', 99], [null, 92]]);
  assert.strictEqual(p.anonym, true);
  assert.strictEqual(p.stand, '2026-12-08');
  assert.deepStrictEqual(m365.postfaecher(''), { anzahl: 0, voll: [], anonym: false, stand: null });
  assert.throws(() => m365.postfaecher('a,b\n1,2\n'), /unbekanntes Format/);
});

test('M365: Ankündigungen – neue der letzten 14 Tage und offene Fristen', () => {
  const jetzt = Date.parse('2026-12-10T12:00:00Z');
  const a = m365.ankuendigungen([
    { id: 'MC1', title: 'Altes Outlook wird abgeschaltet', lastModifiedDateTime: '2026-12-05T00:00:00Z', actionRequiredByDateTime: '2026-12-20T00:00:00Z', services: ['Exchange Online'] },
    { id: 'MC2', title: 'Neu', lastModifiedDateTime: '2026-12-09T00:00:00Z' },
    { id: 'MC3', title: 'Frist vorbei', lastModifiedDateTime: '2026-10-01T00:00:00Z', actionRequiredByDateTime: '2026-11-01T00:00:00Z' },
  ], jetzt);
  assert.strictEqual(a.neu, 2);
  assert.deepStrictEqual(a.handeln.map(x => x.kennung), ['MC1']);
});

const m365Env = () => { process.env.M365_TENANT_ID = 'mandant'; process.env.M365_CLIENT_ID = 'app'; process.env.M365_CLIENT_SECRET = 'geheim'; m365._zuruecksetzen(); };
const text = (status, inhalt) => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(inhalt), text: async () => inhalt });

test('M365: Abruf liest nur per GET; ein fehlendes Recht lässt nur diesen Teil ausfallen', async () => {
  m365Env();
  const aufrufe = [];
  const holen = async (url, opt = {}) => {
    aufrufe.push(`${opt.method || 'GET'} ${url}`);
    if (url.includes('login.microsoftonline.com/mandant/')) return text(200, '{"access_token":"t","expires_in":3600}');
    if (url.endsWith('/healthOverviews')) return text(200, JSON.stringify({ value: [{ service: 'Exchange Online', status: 'serviceOperational' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/seite2' }));
    if (url.endsWith('/seite2')) return text(200, '{"value":[{"service":"Microsoft Teams","status":"serviceDegradation"}]}');
    if (url.includes('/issues')) return text(200, '{"value":[]}');
    if (url.includes('/messages')) return text(403, '{}');
    if (url.endsWith('/subscribedSkus')) return text(200, '{"value":[{"skuPartNumber":"SPB","consumedUnits":5,"capabilityStatus":"Enabled","prepaidUnits":{"enabled":5,"warning":0,"suspended":0}}]}');
    if (url.includes('getMailboxUsageDetail')) return text(200, 'Display Name,Is Deleted,Storage Used (Byte),Prohibit Send Quota (Byte)\nAnna,False,95,100\n');
    return text(404, '{}');
  };
  const m = await m365.status({ holen });
  assert.strictEqual(m.erreichbar, true);
  assert.strictEqual(m.dienste.daten.geprueft, 2);
  assert.deepStrictEqual(m.dienste.daten.stoerungen.map(s => s.dienst), ['Microsoft Teams']);
  assert.match(m.meldungen.fehler, /ServiceMessage\.Read\.All/);
  assert.strictEqual(m.lizenzen.daten[0].plan, 'Business Premium');
  assert.strictEqual(m.postfaecher.daten.voll[0].pct, 95);
  assert.deepStrictEqual(aufrufe.filter(a => !a.startsWith('GET ')), ['POST https://login.microsoftonline.com/mandant/oauth2/v2.0/token']);
  const vorher = aufrufe.length;
  await m365.status({ holen });
  assert.strictEqual(aufrufe.length, vorher, 'zweiter Abruf kommt aus dem Speicher');
});

test('M365: falscher Schlüssel und fehlende Zugangsdaten', async () => {
  m365Env();
  const m = await m365.status({ holen: async () => text(401, '{"error":"invalid_client"}') });
  assert.deepStrictEqual([m.erreichbar, m.fehler], [false, 'Anmeldung abgelehnt: Schlüssel falsch oder abgelaufen']);
  delete process.env.M365_CLIENT_SECRET;
  m365._zuruecksetzen();
  assert.deepStrictEqual(await m365.status({ holen: async () => { throw new Error('darf nicht aufgerufen werden'); } }), { eingerichtet: false });
});

test('Zu erledigen: Microsoft 365', () => {
  const jetzt = Date.parse('2026-12-10T12:00:00Z');
  const d = gesund();
  d.m365 = { eingerichtet: false };
  assert.deepStrictEqual(aufgaben(d, jetzt), []);
  d.m365 = { eingerichtet: true, erreichbar: true,
    dienste: { daten: { geprueft: 30, stoerungen: [{ dienst: 'Exchange Online', ton: 'warn', zustand: 'eingeschränkt', titel: 'Verzögerte Zustellung' }] } },
    postfaecher: { daten: { anzahl: 15, voll: [{ name: 'Anna', pct: 99 }, { name: null, pct: 92 }] } },
    lizenzen: { daten: [{ plan: 'Business Standard', vergeben: 14, gesamt: 15, frei: 1, laeuft_aus: false }, { plan: 'Visio (Plan 2)', vergeben: 1, gesamt: 1, frei: 0, laeuft_aus: true }] },
    meldungen: { fehler: 'Recht fehlt' } };
  const texte = aufgaben(d, jetzt).map(a => `${a.ton}: ${a.text}`);
  assert.deepStrictEqual(texte, [
    'err: Microsoft 365: 1 Postfach ist praktisch voll (Anna).',
    'warn: Microsoft 365: Exchange Online eingeschränkt – Verzögerte Zustellung.',
    'warn: Microsoft 365: 1 Postfach über 90 % voll.',
    'warn: Microsoft 365: Lizenz Visio (Plan 2) läuft aus oder ist gesperrt.',
  ]);
  d.m365 = { eingerichtet: true, erreichbar: true, dienste: { daten: { stoerungen: [] } }, postfaecher: { fehler: 'x' }, lizenzen: { daten: [] },
    meldungen: { daten: { neu: 1, handeln: [{ titel: 'Altes Outlook', bis: '2026-12-15T12:00:00Z' }, { titel: 'Später', bis: '2027-03-01T00:00:00Z' }] } } };
  assert.deepStrictEqual(aufgaben(d, jetzt).map(a => `${a.ton}: ${a.text}`), ['warn: Microsoft 365: Handlung nötig in 5 Tagen – Altes Outlook.']);
  d.m365 = { eingerichtet: true, erreichbar: false, fehler: 'Anmeldung abgelehnt' };
  assert.match(aufgaben(d, jetzt)[0].text, /Microsoft 365: Stand nicht abrufbar \(Anmeldung abgelehnt\)/);
});
