/**
 * #558 Quittung von der Tour im Büro: ein Beleg mit BV-Nummer, der Tour und Stopp hat (Barzahler am Fahrer-Tablet).
 * Kein Lexware-Lieferschein, keine Büro-Korrektur, aber Storno im Büro und in Sammelmail und PDF mit Betrag. Ohne Datenbank.
 * Der Ereignis-Eingang dazu steht in fahrer-542.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { PDFDocument } = require('pdf-lib');

// Datenzugriff ohne MariaDB: Die Abfrage der Sammelmail wird nur mitgeschrieben.
const abfragen = [];
let verbindung = null;
const dbPfad = require.resolve('../src/db');
require.cache[dbPfad] = {
  id: dbPfad, filename: dbPfad, loaded: true,
  exports: { getPool: () => ({ query: async (sql, werte) => { abfragen.push({ sql, werte }); return [[]]; }, getConnection: async () => verbindung }) },
};

const L = require('../src/services/fahrerLieferschein');
const K = require('../src/services/fahrerBelegKorrektur');
const belegeDb = require('../src/services/fahrerBelege');
const { belegePdf, artName, istQuittung } = require('../src/services/fahrerBelegPdf');
const { erstelleSammelmail, mailHtml } = require('../src/services/fahrerSammelmail');
const { erstelleBelegeRouter } = require('../src/routes/api/fahrer/belege');

const pos = (nr, p) => ({ ls_nummer: nr, artikel_nr: '7801200', bezeichnung: 'Propan 11 kg', soll: 2, geliefert: 2, leergut: 2, preis_netto_cent: 2390, mwst_satz: '19.0', ...p });
/** Quittung, wie fahrerBelege sie liefert: BV vom Fahrer-Tablet mit Tour, Stopp und Bestellung. */
const QUITTUNG = {
  ls_nummer: 'BV-T1-0003', belegart: 'BV', geraet_kennung: 'T1', geraet_rolle: 'tablet', fahrer_name: 'Sepp Huber', verkaeufer: null,
  tour_id: 7, tour_name: 'Obing Do', tour_status: 'beendet', buero_check_am: new Date('2026-12-17T16:00:00Z'),
  stopp_id: 70, bestell_id: 'a1b2c3d4-0000-0000-0000-000000000000', kunde_nr: '10042', kunde_name: 'Gasthof zur Post', manuell: 0,
  zahlart: 'bar', summe_netto_cent: 4780, summe_brutto_cent: 5688, erstellt_am: new Date('2026-12-17T09:15:00Z'), unterzeichner: 'Maier',
  storniert_am: null, lexware_id: null, lexware_sperre: null, positionen: [pos('BV-T1-0003')],
};
const BARVERKAUF = {
  ls_nummer: 'BV-L1-0001', belegart: 'BV', geraet_kennung: 'L1', geraet_rolle: 'lager', verkaeufer: 'M. Huber', zahlart: 'bar', tour_id: null,
  erstellt_am: new Date('2026-12-17T08:00:00Z'), storniert_am: null, kunde_nr: null, kunde_name: null, positionen: [pos('BV-L1-0001', { soll: null })],
};

test('Quittung oder Barverkauf: BV vom Fahrer-Gerät oder mit Tour heißt Quittung, BV vom Lager Barverkauf', () => {
  assert.equal(artName(QUITTUNG), 'Quittung');
  assert.equal(artName(BARVERKAUF), 'Barverkauf');
  assert.equal(artName({ ...QUITTUNG, belegart: 'LS' }), 'Lieferschein');
  assert.equal(istQuittung({ belegart: 'BV', geraet_rolle: 'notfall', tour_id: null }), true, 'Tour unbekannt, aber vom Fahrer-Gerät');
  assert.equal(istQuittung({ belegart: 'BV' }), false, 'ohne Angaben: Barverkauf wie bisher');
});

// ── Lexware: aus einer Quittung entsteht kein Lieferschein ───────────────────

test('Lexware: Quittung von der Tour hat keinen Knopf – auch nach Büro-Check, mit Stopp und Bestellung', () => {
  assert.equal(L.belegSperren(QUITTUNG), null);
  assert.equal(L.belegSperren({ ...QUITTUNG, buero_check_am: null }), null);
  assert.equal(L.belegSperren({ ...QUITTUNG, manuell: 1, stopp_id: null, bestell_id: null }), null, 'Quittung ohne Bestellung');
  assert.deepEqual(L.belegSperren({ ...QUITTUNG, belegart: 'LS' }), [], 'derselbe Beleg als Lieferschein wäre frei');
});

test('Lexware: Übergabe einer Quittung wird abgelehnt, Lexware und Shop werden nicht angefasst', async () => {
  const aufrufe = [];
  const merke = (name) => async (...a) => { aufrufe.push(name); return a; };
  const dienst = L.erstelleLieferscheinDienst({
    store: {
      async belegFuerLexware(nr) { return nr === QUITTUNG.ls_nummer ? QUITTUNG : null; },
      bestelltePositionen: merke('bestelltePositionen'), artikelZu: merke('artikelZu'), sperreSetzen: merke('sperreSetzen'),
      sperreLoesen: merke('sperreLoesen'), uebergabeSpeichern: merke('uebergabeSpeichern'), fehlerSpeichern: merke('fehlerSpeichern'),
      bestellungSpeichern: merke('bestellungSpeichern'),
    },
    lexware: { createVoucher: merke('createVoucher') },
    ladeLexArtikel: merke('ladeLexArtikel'),
    shop: { bestellung: merke('bestellung'), kunde: merke('kunde'), sucheKunden: merke('sucheKunden'), bestellungFertig: merke('bestellungFertig') },
    uhr: () => Date.parse('2026-12-17T17:00:00Z'),
  });
  const v = await dienst.vorbereiten(QUITTUNG.ls_nummer);
  assert.equal(v.moeglich, false);
  assert.equal(v.zeilen, undefined, 'keine geplanten Lexware-Zeilen');
  await assert.rejects(dienst.uebergeben(QUITTUNG.ls_nummer, 'Klaus'), (e) => e.status === 409 && e.code === 'nicht_vorgesehen');
  assert.deepEqual(aufrufe, [], 'weder Lexware noch Shop noch Sperre');
});

// ── Büro: Quittung stornieren ja, korrigieren nein (Entscheidung Klaus 10.12.2026) ──

test('Büro-Korrektur: für die Quittung gesperrt, mit Hinweis aufs Storno', () => {
  assert.match(K.sperrgrund(QUITTUNG), /Nur Lieferscheine.*Quittung lässt sich nur stornieren/);
  assert.throws(() => K.pruefeBearbeitbar(QUITTUNG, Date.now()), (e) => e.status === 409 && e.code === 'nicht_aenderbar');
  assert.equal(K.sperrgrund({ ...QUITTUNG, belegart: 'LS' }), null);
});

test('Büro-Storno: Quittung ja (auch ohne Stopp oder mit unbekannter Tour), nur einmal; Barverkauf am Lager nein', () => {
  assert.equal(K.stornoSperrgrund(QUITTUNG), null);
  assert.equal(K.stornoSperrgrund({ ...QUITTUNG, manuell: 1, stopp_id: null }), null);
  assert.equal(K.stornoSperrgrund({ ...QUITTUNG, tour_id: null }), null, 'Tour unbekannt, aber vom Fahrer-Gerät');
  assert.equal(K.stornoSperrgrund({ ...QUITTUNG, storniert_am: new Date() }), 'Der Beleg ist storniert');
  assert.match(K.stornoSperrgrund(BARVERKAUF), /Nur Lieferscheine/);
  assert.throws(() => K.pruefeStornierbar(BARVERKAUF, Date.now()), (e) => e.status === 409 && e.code === 'nicht_aenderbar');
  // Lieferschein: unverändert wie beim Korrigieren
  const ls = { ...QUITTUNG, belegart: 'LS' };
  assert.equal(K.stornoSperrgrund(ls), null);
  assert.match(K.stornoSperrgrund({ ...ls, lexware_id: 'lx-1' }), /schon in Lexware/);
});

async function mitBelegeApi(beleg, fn) {
  const aufrufe = [];
  const store = {
    berlinTagesbeginn: belegeDb.berlinTagesbeginn, berlinTag: belegeDb.berlinTag, naechsterTag: belegeDb.naechsterTag,
    async belegFuerKorrektur(n) { return n === beleg.ls_nummer ? beleg : null; },
    async korrekturSpeichern(n, d) { aufrufe.push(['korrektur', n, d]); return true; },
    async stornoSpeichern(n, d) { aufrufe.push(['storno', n, d]); return true; },
    async detail(n) { return n === beleg.ls_nummer ? { ...beleg, ereignisse: [], korrekturen: [] } : null; },
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: { id: 1, username: 'klaus', fullName: 'Klaus Parzinger' } }; next(); });
  app.use('/', erstelleBelegeRouter({ store, uhr: () => Date.parse('2026-12-18T08:00:00Z') }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const rufe = async (methode, pfad, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${pfad}`, { method: methode, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, daten: await r.json() };
  };
  try { await fn(rufe, aufrufe); } finally { server.close(); }
}

test('Büro-API: Quittung stornieren mit Begründung, am Tag danach; Korrektur bleibt abgelehnt', async () => {
  await mitBelegeApi(QUITTUNG, async (rufe, aufrufe) => {
    const d = (await rufe('GET', '/BV-T1-0003')).daten;
    assert.equal(d.aenderbar.moeglich, false);
    assert.deepEqual(d.stornierbar, { moeglich: true, grund: null });
    assert.equal(d.summen.bruttoCent, 5688);

    const k = await rufe('POST', '/BV-T1-0003/korrektur', { grund: 'vertippt', positionen: [{ id: 1, geliefert: 1, leergut: 1 }] });
    assert.deepEqual([k.status, k.daten.code], [409, 'nicht_aenderbar']);
    assert.equal((await rufe('POST', '/BV-T1-0003/storno', {})).daten.code, 'grund_fehlt');
    const s = await rufe('POST', '/BV-T1-0003/storno', { grund: ' Falscher Betrag kassiert ' });
    assert.equal(s.status, 200, JSON.stringify(s.daten));
    assert.deepEqual(aufrufe.map((a) => [a[0], a[1], a[2].von, a[2].grund]), [['storno', 'BV-T1-0003', 'Klaus Parzinger', 'Falscher Betrag kassiert']]);
  });
});

test('Büro-API: stornierte Quittung und Barverkauf vom Lager lassen sich im Büro nicht stornieren', async () => {
  await mitBelegeApi({ ...QUITTUNG, storniert_am: new Date('2026-12-17T15:00:00Z') }, async (rufe, aufrufe) => {
    assert.deepEqual((await rufe('GET', '/BV-T1-0003')).daten.stornierbar, { moeglich: false, grund: 'Der Beleg ist storniert' });
    assert.equal((await rufe('POST', '/BV-T1-0003/storno', { grund: 'nochmal' })).status, 409);
    assert.deepEqual(aufrufe, []);
  });
  await mitBelegeApi(BARVERKAUF, async (rufe, aufrufe) => {
    assert.equal((await rufe('GET', '/BV-L1-0001')).daten.stornierbar.moeglich, false);
    assert.equal((await rufe('POST', '/BV-L1-0001/storno', { grund: 'Fehlgriff' })).daten.code, 'nicht_aenderbar');
    assert.deepEqual(aufrufe, []);
  });
});

test('Büro-Storno in der Datenbank: Bedingung unter der Sperre lässt Lieferschein und Quittung zu, die Korrektur nur den Lieferschein', async () => {
  const ausgefuehrt = [];
  const conn = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql, werte) { ausgefuehrt.push({ sql: sql.replace(/\s+/g, ' '), werte }); return [[{ ls_nummer: werte[0] }]]; },
  };
  verbindung = conn;
  const am = new Date('2026-12-18T08:00:00Z');
  assert.equal(await belegeDb.stornoSpeichern('BV-T1-0003', { am, von: 'Klaus', grund: 'Falscher Betrag' }), true);
  assert.match(ausgefuehrt[0].sql, /belegart = 'LS' OR \(belegart = 'BV' AND \(tour_id IS NOT NULL OR geraet_id IN \(SELECT id FROM fahrer_geraet WHERE rolle <> 'lager'\)\)\)\) AND storniert_am IS NULL/);
  assert.match(ausgefuehrt[1].sql, /UPDATE fahrer_beleg SET storniert_am = \?, storno_grund = \?, storno_von = \?/);
  ausgefuehrt.length = 0;
  await belegeDb.korrekturSpeichern('LS-T1-0031', { zeilen: [], aenderungen: [], am, von: 'Klaus', grund: 'vertippt' });
  assert.match(ausgefuehrt[0].sql, /WHERE ls_nummer = \? AND belegart = 'LS' AND storniert_am IS NULL/);
});

// ── Sammelmail ───────────────────────────────────────────────────────────────

test('Sammelmail-Abfrage: Lager-Belege und jede BV, also auch die Quittung vom Fahrer-Gerät; Tour-Lieferscheine nicht', async () => {
  const von = new Date('2026-12-16T23:00:00Z'), bis = new Date('2026-12-17T23:00:00Z');
  await belegeDb.lagerTag({ von, bis, stornoSeit: undefined });
  const { sql, werte } = abfragen.at(-1);
  assert.match(sql.replace(/\s+/g, ' '), /WHERE \(g\.rolle = 'lager' OR b\.belegart = 'BV'\) AND \(\(b\.erstellt_am >= \? AND b\.erstellt_am < \?\) OR \(/);
  assert.deepEqual(werte, [von, bis, von, bis]);
});

test('Sammelmail: Quittung mit Fahrer, Kunde und Betrag; zählt zur Bar-Summe und steht als Zwischensumme', () => {
  const html = mailHtml({ tag: '2026-12-17', belege: [{ ...BARVERKAUF, amTag: true }, { ...QUITTUNG, kundeName: QUITTUNG.kunde_name, amTag: true }] });
  assert.match(html, /Lager-Tablets und die Quittungen von den Touren vom 17\.12\.2026/);
  assert.match(html, /<td>BV-T1-0003<\/td><td>10:15<\/td><td>Quittung<\/td><td>Gasthof zur Post<\/td><td>Sepp Huber<\/td><td style="text-align:right">56,88 €<\/td>/);
  assert.match(html, /<td>Barverkauf<\/td><td>ohne Kunde<\/td><td>M\. Huber<\/td>/);
  assert.match(html, /<b>Barverkäufe:<\/b> 2, netto 95,60 €, MwSt\. 19 % 18,16 €, <b>bar eingenommen 113,76 €<\/b>/);
  assert.match(html, /Davon auf Tour kassiert: 1 Quittung, 56,88 €\./);

  const nurLager = mailHtml({ tag: '2026-12-17', belege: [{ ...BARVERKAUF, amTag: true }] });
  assert.match(nurLager, /hier die Belege der Lager-Tablets vom 17\.12\.2026/);
  assert.doesNotMatch(nurLager, /Tour/);
});

test('Sammelmail: Versand mit Quittung – Betreff mit Bar-Summe, PDF im Anhang', async () => {
  const gesendet = [];
  const werte = { sammelmail: JSON.stringify({ an: ['buchhaltung@randl.example'], uhrzeit: '18:00', aktiv: true }) };
  const sm = erstelleSammelmail({
    belege: {
      berlinTagesbeginn: belegeDb.berlinTagesbeginn, berlinTag: belegeDb.berlinTag, naechsterTag: belegeDb.naechsterTag,
      async lagerTag() { return [BARVERKAUF, QUITTUNG].map(({ positionen, ...b }) => b); },
      async positionenZu(nr) { return nr.map((n) => pos(n)); },
    },
    einstellungen: { async lesen(k) { return werte[k] ?? null; }, async setzen(k, v) { werte[k] = v; } },
    senden: async (m) => { gesendet.push(m); },
    uhr: () => Date.parse('2026-12-17T17:05:00Z'),
  });
  const r = await sm.versenden('2026-12-17');
  assert.deepEqual(r, { gesendet: true, an: ['buchhaltung@randl.example'], anzahl: 2 });
  assert.equal(gesendet[0].betreff, 'Lagerbelege 17.12.2026: 2 Belege, bar 113,76 €');
  assert.match(gesendet[0].html, /Davon auf Tour kassiert: 1 Quittung, 56,88 €/);
  assert.ok((await PDFDocument.load(Buffer.from(gesendet[0].anhaenge[0].base64, 'base64'))).getPageCount() >= 1);
});

// ── PDF ──────────────────────────────────────────────────────────────────────

test('PDF: Quittung mit Tour, Fahrer, Preisen und Unterschrift; Tagesliste mit Lager-Barverkauf zusammen', async () => {
  const einzeln = await belegePdf({ titel: `${artName(QUITTUNG)} ${QUITTUNG.ls_nummer}`, belege: [QUITTUNG], tagesliste: false });
  assert.equal((await PDFDocument.load(einzeln)).getTitle(), 'Quittung BV-T1-0003');
  const liste = await belegePdf({ titel: 'Belege 17.12.2026', belege: [BARVERKAUF, QUITTUNG, { ...QUITTUNG, ls_nummer: 'BV-T1-0004', manuell: 1, stopp_id: null }] });
  assert.ok(liste.length > 1500);
});
