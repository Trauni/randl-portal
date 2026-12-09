/**
 * #666 Fahrer-App verteilen: Upload, Download und Feld app für /heute – ohne Datenbank (Speicher im RAM, Ablage in tmp).
 */
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { erstelleFahrerAppRouter } = require('../src/routes/api/fahrer/app');
const fahrerApp = require('../src/services/fahrerApp');

// Echte Manifeste der Fahrer-App (0.11.0-sammel626 = versionCode 38, 0.11.0 = 39), je allein in einem kleinen ZIP
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'apk', name));
const APK = fixture('fahrer-38.apk');
const APK39 = fixture('fahrer-39.apk');

let versionen;
let ordnerPfad;
let server;
let basis;

const store = {
  dateinameFuer: fahrerApp.dateinameFuer,
  async alle() { return [...versionen].sort((a, b) => b.versionCode - a.versionCode); },
  async neueste() { return (await store.alle())[0] || null; },
  async nachCode(c) { return versionen.find((v) => v.versionCode === c) || null; },
  async legeAn(v) { const neu = { ...v, hochgeladenAm: '2026-12-09T10:00:00.000Z' }; versionen.push(neu); return neu; },
  async loesche(c) { const n = versionen.length; versionen = versionen.filter((v) => v.versionCode !== c); return versionen.length < n; },
};

beforeEach(() => {
  versionen = [];
  ordnerPfad = fs.mkdtempSync(path.join(os.tmpdir(), 'fahrer-app-'));
});

afterEach(() => fs.rmSync(ordnerPfad, { recursive: true, force: true }));

before(async () => {
  const app = express();
  app.use((req, res, next) => {
    const wer = req.headers['x-test-user'];
    req.session = { user: wer ? { username: wer, fullName: wer === 'klaus' ? 'Klaus Parzinger' : 'Sepp Huber' } : null };
    next();
  });
  app.use('/api/fahrer-app', erstelleFahrerAppRouter({ store, ordner: () => ordnerPfad, darfHochladen: (req) => req.session.user?.username === 'klaus' }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  basis = `http://127.0.0.1:${server.address().port}/api/fahrer-app`;
});
after(() => server.close());

// versionCode/versionName im Formular schickt die Seite nicht mehr; im Test zeigen sie, dass das Portal sie übergeht
function formular({ datei = APK, name = 'app-release.apk', versionCode, versionName, hinweis } = {}) {
  const fd = new FormData();
  if (versionCode != null) fd.append('versionCode', versionCode);
  if (versionName != null) fd.append('versionName', versionName);
  if (hinweis) fd.append('hinweis', hinweis);
  if (datei) fd.append('datei', new Blob([datei]), name);
  return fd;
}

const hochladen = async (fd, wer = 'klaus') => {
  const r = await fetch(basis, { method: 'POST', body: fd, headers: { 'x-test-user': wer } });
  return { status: r.status, daten: await r.json() };
};

test('Upload: Datei landet als fahrer-app-<versionCode>.apk, Download liefert sie mit APK-Typ', async () => {
  const { status, daten } = await hochladen(formular({ hinweis: 'Ladungsgewicht' }));
  assert.equal(status, 201, JSON.stringify(daten));
  assert.equal(daten.versionCode, 38);
  assert.equal(daten.versionName, '0.11.0-sammel626');
  assert.equal(daten.groesse, APK.length);
  assert.equal(daten.hochgeladenVon, 'Klaus Parzinger');
  assert.match(daten.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(fs.readdirSync(ordnerPfad).filter((f) => f !== '.tmp'), ['fahrer-app-38.apk']);
  assert.deepEqual(fs.readdirSync(path.join(ordnerPfad, '.tmp')), [], 'keine Reste im tmp');

  const r = await fetch(`${basis}/download`, { headers: { 'x-test-user': 'sepp' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.match(r.headers.get('content-disposition'), /randl-fahrer-app-0\.11\.0-sammel626\.apk/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), APK);
});

test('Upload nur mit Recht, Liste der Versionen nur für Admins', async () => {
  const { status } = await hochladen(formular(), 'sepp');
  assert.equal(status, 403);
  assert.ok(!fs.existsSync(path.join(ordnerPfad, '.tmp')) || fs.readdirSync(path.join(ordnerPfad, '.tmp')).length === 0);
  await hochladen(formular());
  const sepp = await (await fetch(basis, { headers: { 'x-test-user': 'sepp' } })).json();
  assert.equal(sepp.neueste.versionCode, 38);
  assert.equal(sepp.darfHochladen, false);
  assert.ok(!('versionen' in sepp));
  const klaus = await (await fetch(basis, { headers: { 'x-test-user': 'klaus' } })).json();
  assert.equal(klaus.versionen.length, 1);
  assert.equal((await fetch(`${basis}/38`, { method: 'DELETE', headers: { 'x-test-user': 'sepp' } })).status, 403);
});

test('Upload prüft Datei; versionCode muss steigen', async () => {
  assert.equal((await hochladen(formular({ name: 'app.zip' }))).status, 400);
  assert.equal((await hochladen(formular({ datei: Buffer.from('kein zip') }))).status, 400);
  assert.equal((await hochladen(formular({ datei: null }))).status, 400);
  assert.equal(versionen.length, 0);

  assert.equal((await hochladen(formular())).status, 201);
  const gleich = await hochladen(formular());
  assert.equal(gleich.status, 409);
  assert.match(gleich.daten.error, /größer als 38/);
  assert.equal((await hochladen(formular({ datei: APK39 }))).status, 201);
  assert.equal((await store.neueste()).versionName, '0.11.0');
  assert.deepEqual(fs.readdirSync(path.join(ordnerPfad, '.tmp')), []);
});

test('versionCode und versionName kommen aus der APK, nicht aus dem Formular (Fehler vom 09.12.2026)', async () => {
  // Fall vom ersten Upload: APK mit versionCode 37/38, im Formular eine höhere Zahl eingetragen
  const { status, daten } = await hochladen(formular({ versionCode: '99', versionName: '9.9.9' }));
  assert.equal(status, 201, JSON.stringify(daten));
  assert.equal(daten.versionCode, 38);
  assert.equal(daten.versionName, '0.11.0-sammel626');
  assert.deepEqual(fs.readdirSync(ordnerPfad).filter((f) => f !== '.tmp'), ['fahrer-app-38.apk']);
});

test('APK ohne lesbares Manifest oder mit fremdem package wird abgelehnt, nichts bleibt liegen', async () => {
  const ohne = await hochladen(formular({ datei: fixture('ohne-manifest.apk') }));
  assert.equal(ohne.status, 400);
  assert.equal(ohne.daten.code, 'apk_unlesbar');
  assert.match(ohne.daten.error, /kein AndroidManifest/);

  const kaputt = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('rest einer apk')]);
  assert.equal((await hochladen(formular({ datei: kaputt }))).daten.code, 'apk_unlesbar');

  const fremd = await hochladen(formular({ datei: fixture('fremd-39.apk') }));
  assert.equal(fremd.status, 400);
  assert.equal(fremd.daten.code, 'falsche_app');
  assert.match(fremd.daten.error, /de\.fremd\.fahrer/);

  assert.equal(versionen.length, 0);
  assert.deepEqual(fs.readdirSync(ordnerPfad).filter((f) => f !== '.tmp'), []);
  assert.deepEqual(fs.readdirSync(path.join(ordnerPfad, '.tmp')), []);
});

test('apkManifest liest package, versionCode und versionName aus dem binären Manifest', async () => {
  const { leseApk } = require('../src/utils/apkManifest');
  assert.deepEqual(await leseApk(path.join(__dirname, 'fixtures', 'apk', 'fahrer-39.apk')),
    { package: 'de.randl.fahrer', versionCode: 39, versionName: '0.11.0' });
});

test('Entfernen löscht Zeile und Datei; ohne Version liefert Download 404', async () => {
  assert.equal((await fetch(`${basis}/download`, { headers: { 'x-test-user': 'sepp' } })).status, 404);
  await hochladen(formular());
  const r = await fetch(`${basis}/38`, { method: 'DELETE', headers: { 'x-test-user': 'klaus' } });
  assert.equal(r.status, 204);
  assert.equal(versionen.length, 0);
  assert.ok(!fs.existsSync(path.join(ordnerPfad, 'fahrer-app-38.apk')));
  assert.equal((await fetch(`${basis}/38`, { method: 'DELETE', headers: { 'x-test-user': 'klaus' } })).status, 404);
});

test('Feld app für /heute: neueste Version, url unter https://randlweb.de/, sonst null', async () => {
  assert.equal(await fahrerApp.fuerHeute(store), null);
  await hochladen(formular());
  await hochladen(formular({ datei: APK39 }));
  const app = await fahrerApp.fuerHeute(store);
  assert.deepEqual(app, { versionCode: 39, versionName: '0.11.0', url: 'https://randlweb.de/fahrer-app' });
  assert.ok(app.url.startsWith('https://randlweb.de/'), 'die App öffnet nichts anderes');
});

test('Ablage liegt außerhalb des Webroots (neben public_html), wenn FAHRER_APP_DIR fehlt', () => {
  const alt = process.env.FAHRER_APP_DIR;
  delete process.env.FAHRER_APP_DIR;
  try {
    const portal = path.resolve(__dirname, '..');
    const ordner = path.resolve(fahrerApp.ordner());
    assert.ok(!ordner.startsWith(portal + path.sep), ordner);
    assert.equal(ordner, path.join(path.dirname(path.dirname(portal)), 'fahrer-app'));
  } finally {
    if (alt !== undefined) process.env.FAHRER_APP_DIR = alt;
  }
});

test('Upload-Recht fahrer.app: nur Geschäftsführung und Backoffice, nicht Gashandel und nicht Mitarbeiter', () => {
  const { hasArea } = require('../src/utils/permissions');
  assert.equal(hasArea('mitarbeiter', ['geschaeftsfuehrung'], 'fahrer.app'), true);
  assert.equal(hasArea('mitarbeiter', ['backoffice'], 'fahrer.app'), true);
  assert.equal(hasArea('mitarbeiter', ['gashandel'], 'fahrer.app'), false);
  assert.equal(hasArea('mitarbeiter', [], 'fahrer.app'), false);
  assert.equal(hasArea('freelancer', [], 'dashboard'), true, 'Download für alle mit Login (Bereich dashboard)');
});
