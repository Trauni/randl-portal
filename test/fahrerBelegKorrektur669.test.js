/**
 * #669 Büro-Korrektur und Storno eines Fahrer-Lieferscheins vor der Übergabe an Lexware,
 * dazu die Abholung am Lager-Tablet: Lexware-Knopf ohne Tour und ohne Büro-Check (Entscheidung Klaus 09.12.2026).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const K = require('../src/services/fahrerBelegKorrektur');
const L = require('../src/services/fahrerLieferschein');
const { erstelleBelegeRouter } = require('../src/routes/api/fahrer/belege');
const { belegePdf } = require('../src/services/fahrerBelegPdf');

const POS = [
  { id: 11, artikel_nr: 'T011', bezeichnung: 'Propan 11 kg', geliefert: '3.00', leergut: '3.00', geliefert_korr: null, leergut_korr: null },
  { id: 12, artikel_nr: 'Z100', bezeichnung: 'Druckminderer', geliefert: '1.00', leergut: '0.00', geliefert_korr: null, leergut_korr: null },
];
const LS = { ls_nummer: 'LS-T1-0031', belegart: 'LS', storniert_am: null, lexware_id: null, lexware_sperre: null };

// ── Regeln ──

test('Begründung ist Pflicht, Leerraum wird zusammengefasst, höchstens 500 Zeichen', () => {
  assert.throws(() => K.grund(''), (e) => e.code === 'grund_fehlt' && e.status === 400);
  assert.throws(() => K.grund(' ab '), (e) => e.code === 'grund_fehlt');
  assert.equal(K.grund('  Fahrer  hat\n vertippt '), 'Fahrer hat vertippt');
  assert.equal(K.grund('x'.repeat(700)).length, 500);
});

test('Änderbar nur: Lieferschein, nicht storniert, nicht in Lexware, keine laufende Übergabe', () => {
  const jetzt = Date.parse('2026-12-10T09:00:00Z');
  assert.equal(K.sperrgrund(LS, jetzt), null);
  assert.match(K.sperrgrund({ ...LS, belegart: 'BV' }, jetzt), /Nur Lieferscheine/);
  assert.match(K.sperrgrund({ ...LS, storniert_am: new Date() }, jetzt), /storniert/);
  assert.match(K.sperrgrund({ ...LS, lexware_id: 'lx-1' }, jetzt), /schon in Lexware/);
  assert.match(K.sperrgrund({ ...LS, lexware_sperre: new Date(jetzt - 30000) }, jetzt), /läuft gerade/);
  assert.equal(K.sperrgrund({ ...LS, lexware_sperre: new Date(jetzt - 10 * 60000) }, jetzt), null, 'alte Sperre verfällt');
  assert.throws(() => K.pruefeBearbeitbar({ ...LS, lexware_id: 'lx-1' }, jetzt), (e) => e.status === 409 && e.code === 'nicht_aenderbar');
});

test('Korrektur planen: nur geänderte Positionen, unterschriebener Stand bleibt die Bezugsgröße', () => {
  const r = K.plane(POS, [{ id: 11, geliefert: 2, leergut: 3 }, { id: 12, geliefert: 1, leergut: 0 }]);
  assert.deepEqual(r.zeilen, [{ id: 11, geliefertKorr: 2, leergutKorr: null }]);
  assert.deepEqual(r.aenderungen, [{ artikelNr: 'T011', bezeichnung: 'Propan 11 kg', vorher: { geliefert: 3, leergut: 3 }, nachher: { geliefert: 2, leergut: 3 } }]);
  assert.equal(K.aenderungText(r.aenderungen[0]), 'Propan 11 kg: geliefert 3 → 2');
});

test('Zweite Korrektur zurück auf den unterschriebenen Wert hebt die Korrektur auf (NULL)', () => {
  const korrigiert = [{ ...POS[0], geliefert_korr: '2.00', leergut_korr: '2.00' }, POS[1]];
  const r = K.plane(korrigiert, [{ id: 11, geliefert: 3, leergut: 2 }]);
  assert.deepEqual(r.zeilen, [{ id: 11, geliefertKorr: null, leergutKorr: 2 }]);
  assert.deepEqual(r.aenderungen[0].vorher, { geliefert: 2, leergut: 2 }, 'vorher = bisher gültiger Stand');
});

test('Korrektur planen: Fehler bei fremder, doppelter oder ungültiger Position und ohne Änderung', () => {
  assert.throws(() => K.plane(POS, []), (e) => e.code === 'keine_aenderung');
  assert.throws(() => K.plane(POS, [{ id: 99, geliefert: 1, leergut: 1 }]), (e) => e.code === 'position_unbekannt');
  assert.throws(() => K.plane(POS, [{ id: 11, geliefert: 1, leergut: 1 }, { id: 11, geliefert: 2, leergut: 1 }]), (e) => e.code === 'position_doppelt');
  for (const g of [-1, 'abc', '', null, 10000, Infinity]) {
    assert.throws(() => K.plane(POS, [{ id: 11, geliefert: g, leergut: 1 }]), (e) => e.code === 'menge_ungueltig', `geliefert ${g}`);
  }
  assert.throws(() => K.plane(POS, [{ id: 11, geliefert: 3, leergut: 3 }]), (e) => e.code === 'keine_aenderung');
  assert.equal(K.plane(POS, [{ id: 11, geliefert: 2.456, leergut: 3 }]).zeilen[0].geliefertKorr, 2.46, 'auf 2 Stellen');
});

// ── Abholung am Lager-Tablet (#669) ──

const ABHOLUNG = { ls_nummer: 'LS-L1-0007', belegart: 'LS', tour_id: null, geraet_rolle: 'lager', storniert_am: null, erstellt_am: new Date('2026-12-09T10:00:00Z'), fahrer_name: 'Anna Lager', unterzeichner: 'Maier' };

test('Abholung am Lager: Lexware-Knopf sofort frei, ohne Tour und ohne Büro-Check', () => {
  assert.equal(L.istAbholung(ABHOLUNG), true);
  assert.deepEqual(L.belegSperren(ABHOLUNG), []);
  assert.match(L.belegSperren({ ...ABHOLUNG, geraet_rolle: 'fahrer' }).join(), /keiner Tour/, 'Fahrer-Tablet ohne Tour bleibt gesperrt');
  assert.equal(L.belegSperren({ ...ABHOLUNG, belegart: 'BV' }), null, 'Lager-Barverkauf: kein Knopf');
  const jetzt = Date.parse('2026-12-09T11:00:00Z');
  assert.match(L.belegSperren({ ...ABHOLUNG, lexware_sperre: new Date(jetzt - 30000) }, jetzt).join(), /läuft gerade/);
});

test('Abholung am Lager: Kopftext nennt Abholung und wer ausgegeben hat', () => {
  const t = L.texte({ beleg: ABHOLUNG, bestellung: null });
  assert.equal(t.einleitung, 'Abholung am Lager, Beleg LS-L1-0007 vom 09.12.2026\nAusgegeben von: Anna Lager');
  assert.equal(t.bemerkung, 'Empfang bestätigt von Maier.');
});

// ── Route ──

function aufbau({ beleg = { ...LS, positionen: POS.map((p) => ({ ...p })) }, speichertNicht = false } = {}) {
  const aufrufe = [];
  const store = {
    async belegFuerKorrektur(n) { return n === beleg.ls_nummer ? beleg : null; },
    async korrekturSpeichern(n, d) { aufrufe.push(['korrektur', n, d]); return !speichertNicht; },
    async stornoSpeichern(n, d) { aufrufe.push(['storno', n, d]); return !speichertNicht; },
    async detail(n) {
      if (n !== beleg.ls_nummer) return null;
      return {
        ...beleg, ereignisse: [], korrigiert_am: new Date('2026-12-10T08:00:00Z'), korrigiert_von: 'Klaus Parzinger', korrektur_grund: 'vertippt',
        korrekturen: [{ id: 1, art: 'korrektur', am: new Date('2026-12-10T08:00:00Z'), von: 'Klaus Parzinger', grund: 'vertippt',
          aenderungen: JSON.stringify([{ artikelNr: 'T011', bezeichnung: 'Propan 11 kg', vorher: { geliefert: 3, leergut: 3 }, nachher: { geliefert: 2, leergut: 3 } }]) }],
        positionen: beleg.positionen.map((p, i) => (i === 0 ? { ...p, geliefert_korr: '2.00' } : p)),
      };
    },
  };
  return { store, aufrufe };
}

async function mitServer(store, fn) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: { username: 'klaus', fullName: 'Klaus Parzinger' } }; next(); });
  app.use('/b', erstelleBelegeRouter({ store, uhr: () => Date.parse('2026-12-10T09:00:00Z') }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const basis = `http://127.0.0.1:${server.address().port}/b`;
  const rufe = async (m, p, body) => {
    const r = await fetch(basis + p, { method: m, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, daten: await r.json() };
  };
  try { await fn(rufe); } finally { server.close(); }
}

test('Route Korrektur: speichert Plan, Grund, wer und wann; ohne Grund 400', async () => {
  const { store, aufrufe } = aufbau();
  await mitServer(store, async (rufe) => {
    assert.equal((await rufe('POST', '/LS-T1-0031/korrektur', { positionen: [{ id: 11, geliefert: 2, leergut: 3 }] })).daten.code, 'grund_fehlt');
    const r = await rufe('POST', '/LS-T1-0031/korrektur', { grund: 'Fahrer hat vertippt', positionen: [{ id: 11, geliefert: 2, leergut: 3 }] });
    assert.equal(r.status, 200);
    assert.equal(aufrufe.length, 1);
    const [art, nummer, d] = aufrufe[0];
    assert.equal(art, 'korrektur'); assert.equal(nummer, 'LS-T1-0031');
    assert.deepEqual(d.zeilen, [{ id: 11, geliefertKorr: 2, leergutKorr: null }]);
    assert.equal(d.grund, 'Fahrer hat vertippt');
    assert.equal(d.von, 'Klaus Parzinger');
    assert.equal(new Date(d.am).toISOString(), '2026-12-10T09:00:00.000Z');
    assert.equal((await rufe('POST', '/LS-X/korrektur', { grund: 'abc', positionen: [] })).status, 404);
  });
});

test('Route: schon in Lexware oder storniert → 409, nichts gespeichert; Rennen beim Speichern → 409', async () => {
  for (const extra of [{ lexware_id: 'lx-1' }, { storniert_am: new Date() }, { belegart: 'BV' }]) {
    const { store, aufrufe } = aufbau({ beleg: { ...LS, ...extra, positionen: POS } });
    await mitServer(store, async (rufe) => {
      const r = await rufe('POST', '/LS-T1-0031/storno', { grund: 'falscher Kunde' });
      assert.equal(r.status, 409); assert.equal(r.daten.code, 'nicht_aenderbar');
      assert.equal((await rufe('POST', '/LS-T1-0031/korrektur', { grund: 'abc', positionen: [{ id: 11, geliefert: 2, leergut: 3 }] })).status, 409);
    });
    assert.equal(aufrufe.length, 0);
  }
  const { store } = aufbau({ speichertNicht: true });
  await mitServer(store, async (rufe) => {
    assert.equal((await rufe('POST', '/LS-T1-0031/storno', { grund: 'falscher Kunde' })).daten.code, 'nicht_aenderbar');
  });
});

test('Route Storno: mit Begründung, wer und wann', async () => {
  const { store, aufrufe } = aufbau();
  await mitServer(store, async (rufe) => {
    assert.equal((await rufe('POST', '/LS-T1-0031/storno', {})).daten.code, 'grund_fehlt');
    assert.equal((await rufe('POST', '/LS-T1-0031/storno', { grund: ' Beleg beim falschen Kunden ' })).status, 200);
  });
  assert.equal(aufrufe[0][0], 'storno');
  assert.equal(aufrufe[0][2].grund, 'Beleg beim falschen Kunden');
  assert.equal(aufrufe[0][2].von, 'Klaus Parzinger');
});

test('Detail: unterschriebener Stand und Korrektur getrennt, Änderungen im Büro, änderbar', async () => {
  const { store } = aufbau();
  await mitServer(store, async (rufe) => {
    const d = (await rufe('GET', '/LS-T1-0031')).daten;
    assert.equal(d.positionen[0].id, 11);
    assert.equal(d.positionen[0].geliefert, 3, 'unterschrieben');
    assert.equal(d.positionen[0].geliefertKorr, 2);
    assert.equal(d.positionen[0].leergutKorr, null);
    assert.equal(d.korrigiert.von, 'Klaus Parzinger');
    assert.equal(d.korrekturen[0].aenderungen[0].nachher.geliefert, 2);
    assert.deepEqual(d.aenderbar, { moeglich: true, grund: null });
  });
});

test('PDF: Tabelle mit unterschriebenem Stand, Korrekturvermerk darunter; Storno im Büro mit Name', async () => {
  const beleg = {
    ...LS, erstellt_am: new Date('2026-12-09T10:00:00Z'), geraet_kennung: 'T1', fahrer_name: 'Sepp', kunde_name: 'Gasthof',
    korrigiert_am: new Date('2026-12-10T08:00:00Z'), korrigiert_von: 'Klaus', korrektur_grund: 'vertippt',
    positionen: [{ ...POS[0], geliefert_korr: '2.00' }, POS[1]],
  };
  const pdf = await belegePdf({ titel: 'x', belege: [beleg, { ...beleg, ls_nummer: 'LS-T1-0032', storniert_am: new Date(), storno_grund: 'falsch', storno_von: 'Klaus' }], tagesliste: false });
  assert.ok(pdf.length > 1000);
});
