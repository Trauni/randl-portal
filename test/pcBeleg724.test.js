/**
 * #724 Belege am PC: Lieferschein und Barverkauf ohne Tablet – ohne Datenbank, ohne Shop, ohne Lexware.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { erstellePcBelegeRouter } = require('../src/routes/api/fahrer/pc-belege');
const { erstelleBelegeRouter } = require('../src/routes/api/fahrer/belege');
const { erstelleGeraeteRouter } = require('../src/routes/api/fahrer/geraete');
const { abgleichBeleg, kontextAus } = require('../src/utils/wawiAbgleichRegeln');
const { stornoSperrgrund, sperrgrund } = require('../src/services/fahrerBelegKorrektur');
const { belegSperren, texte } = require('../src/services/fahrerLieferschein');
const { artName, istQuittung } = require('../src/services/fahrerBelegPdf');
const { mailHtml } = require('../src/services/fahrerSammelmail');
const plan = require('../src/services/fahrerPlanung');

const JETZT = Date.UTC(2026, 11, 28, 9);
const B1 = '11111111-1111-4111-8111-111111111111', V1 = '22222222-2222-4222-8222-222222222222';
const ARTIKEL = [
  { artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', typ: 'F', preis_netto_cent: 2390, mwst_satz: '19.0', pfand_artikel_nr: '7801200', aktiv: 1 },
  { artikel_nr: '7801200', bezeichnung: 'Pfand 11 kg', typ: 'P', preis_netto_cent: 4000, mwst_satz: '19.0', aktiv: 1 },
  { artikel_nr: 'SCHL', bezeichnung: 'Schlauch', typ: 'Z', preis_netto_cent: 1250, mwst_satz: '19.0', aktiv: 1 },
  { artikel_nr: 'OHNE', bezeichnung: 'Ohne Preis', typ: 'F', preis_netto_cent: null, mwst_satz: null, aktiv: 1 },
  { artikel_nr: 'ALT', bezeichnung: 'Alter Artikel', typ: 'F', preis_netto_cent: 100, mwst_satz: '19.0', aktiv: 0 },
];
const ORTE = [
  { id: 3, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-01' }, { id: 4, name: 'Seeon', art: 'lager', aktiv: 1, gezaehlt_am: null },
  { id: 5, name: 'Altes Lager', art: 'lager', aktiv: 0 }, { id: 6, name: 'Sprinter', art: 'fahrzeug', aktiv: 1 }, { id: 9, name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
];
const bestellung = (x = {}) => ({
  id: B1, status: 'new', customer_name: 'Gasthof Post', lexware_customer_number: '10511', delivery_strasse: 'Dorfstr. 1', delivery_plz: '83370', delivery_ort: 'Seeon',
  items: [{ product_id: '7801100', quantity: 3, emptyReturn: 2 }, { product_id: 'SCHL', quantity: 1 }], ...x,
});

async function mitServer({ barverkauf = false, best = bestellung(), touren = new Map(), vermerke = new Map(), vorhanden = null } = {}, fn) {
  const gespeichert = [];
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: { username: 'klaus', fullName: 'Klaus Parzinger' } }; next(); });
  app.use(erstellePcBelegeRouter({
    store: {
      artikel: async (auch) => ARTIKEL.filter((a) => a.aktiv || auch.includes(a.artikel_nr)),
      zuVorgang: async () => vorhanden || (gespeichert.length ? { nummer: 'LS-BUERO-0001', eingabe: gespeichert[0].eingabe } : null),
      speichere: async (b) => { gespeichert.push(b); return { nummer: `${b.art}-BUERO-0001`, doppelt: false }; },
    },
    planung: { tourenZuBestellungen: async () => touren, bestellVermerke: async () => vermerke },
    einstellungen: { lesen: async (k) => (k === 'pc_barverkauf' && barverkauf ? '1' : null) },
    holeLager: async () => ({ orte: ORTE, standardLagerId: '3' }),
    holeKundenstamm: async () => [{ id: '10511', name: 'Gasthof Post', adresse: 'Seeon', barzahler: false }, { id: '10609', name: 'Imbiss SAD', adresse: null, barzahler: true }],
    holeBestellung: async (id) => (best && id === B1 ? best : null), uhr: () => JETZT,
  }));
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  const rufe = async (methode, pfad, body) => {
    const r = await fetch(`http://127.0.0.1:${s.address().port}${pfad}`, { method: methode, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, daten: await r.json() };
  };
  try { await fn(rufe, gespeichert); } finally { s.close(); }
}
const LS = { vorgang: V1, art: 'LS', kundeNr: '10511', lagerOrtId: 3, positionen: [{ artikelNr: '7801100', geliefert: 2, leergut: 1 }] };
const BV = { ...LS, art: 'BV', kundeNr: null };

test('Formular: nur aktive Lager, Standard-Lager als Vorschlag, kein Pfand und nichts Inaktives zur Auswahl', async () => {
  await mitServer({}, async (rufe) => {
    const f = (await rufe('GET', '/formular')).daten;
    assert.deepEqual(f.lagerorte.map((o) => [o.id, o.gezaehlt]), [[3, true], [4, false]]);
    assert.equal(f.vorschlagId, 3);
    assert.equal(f.barverkauf, false);
    assert.deepEqual(f.artikel.map((a) => a.artikelNr), ['7801100', 'SCHL', 'OHNE']);
    assert.deepEqual((await rufe('GET', '/kunden?q=imb%20sad')).daten, [{ kundeNr: '10609', name: 'Imbiss SAD', adresse: null, barzahler: true }]);
  });
});

test('Lieferschein frei: Kunde aus dem Stamm, Lagerort und Verkäufer am Beleg, keine Preise', async () => {
  await mitServer({}, async (rufe, gespeichert) => {
    const r = await rufe('POST', '/', { ...LS, empfaenger: '  Herr   Maier ' });
    assert.equal(r.status, 201); assert.equal(r.daten.nummer, 'LS-BUERO-0001');
    const b = gespeichert[0];
    assert.equal(b.kundeName, 'Gasthof Post'); assert.equal(b.lagerOrtId, 3); assert.equal(b.empfaenger, 'Herr Maier'); assert.equal(b.verkaeufer, 'Klaus Parzinger');
    assert.equal(b.summen, null);
    assert.deepEqual(b.positionen, [{ artikelNr: '7801100', bezeichnung: 'Propan 11 kg', soll: null, sollLeergut: null, geliefert: 2, leergut: 1, preisNettoCent: null, mwstSatz: null }]);
  });
});

test('Eingaben, die nicht gehen, speichern nichts', async () => {
  await mitServer({ barverkauf: true }, async (rufe, gespeichert) => {
    const pos = (artikelNr, geliefert = 1, leergut = 0) => ({ positionen: [{ artikelNr, geliefert, leergut }] });
    for (const [body, code] of [
      [{ ...LS, vorgang: 'x' }, 'ungueltig'], [{ ...LS, art: 'XX' }, 'ungueltig'], [{ ...LS, positionen: [] }, 'keine_positionen'],
      [{ ...LS, kundeNr: null }, 'kunde_fehlt'], [{ ...LS, kundeNr: '99999' }, 'kunde_unbekannt'],
      [{ ...LS, lagerOrtId: null }, 'lagerort_fehlt'], [{ ...LS, lagerOrtId: 6 }, 'lagerort_fehlt'], [{ ...LS, lagerOrtId: 5 }, 'lagerort_fehlt'],
      [{ ...LS, ...pos('GIBTSNICHT') }, 'artikel_unbekannt'], [{ ...LS, ...pos('ALT') }, 'artikel_unbekannt'], [{ ...LS, ...pos('7801200') }, 'artikel_nicht_waehlbar'],
      [{ ...LS, ...pos('7801100', -1) }, 'menge_ungueltig'], [{ ...LS, ...pos('7801100', 'zwei') }, 'menge_ungueltig'], [{ ...LS, ...pos('7801100', 0) }, 'keine_positionen'],
      [{ ...LS, ...pos('SCHL', 1, 1) }, 'kein_leergut'], [{ ...LS, positionen: [...LS.positionen, ...LS.positionen] }, 'artikel_doppelt'],
      [{ ...BV, ...pos('OHNE') }, 'preis_fehlt'], [{ ...BV, ...pos('7801100', 0, 2) }, 'keine_positionen'],
    ]) assert.equal((await rufe('POST', '/', body)).daten.code, code, JSON.stringify(body));
    assert.equal(gespeichert.length, 0);
  });
});

test('Barverkauf: nur mit Schalter; Preis aus dem Artikelstamm, nie aus der Eingabe; Kunde wahlweise', async () => {
  await mitServer({}, async (rufe, gespeichert) => {
    const r = await rufe('POST', '/', BV);
    assert.equal(r.status, 403); assert.equal(r.daten.code, 'bv_nicht_erlaubt'); assert.equal(gespeichert.length, 0);
  });
  await mitServer({ barverkauf: true }, async (rufe, gespeichert) => {
    assert.equal((await rufe('POST', '/', { ...BV, positionen: [{ artikelNr: '7801100', geliefert: 2, leergut: 2, preisNettoCent: 1 }, { artikelNr: 'SCHL', geliefert: 1 }] })).status, 201);
    assert.equal(gespeichert[0].kundeNr, null);
    assert.equal(gespeichert[0].positionen[0].preisNettoCent, 2390);
    assert.equal(gespeichert[0].summen.bruttoCent, 7176, 'wie in App und Sammelmail');
  });
});

test('Zu einer Bestellung: Kunde und Soll aus der Bestellung, weggelassene Artikel stehen mit 0 da', async () => {
  await mitServer({}, async (rufe, gespeichert) => {
    const v = (await rufe('GET', `/bestellung/${B1}`)).daten;
    assert.deepEqual(v.positionen.map((p) => [p.artikelNr, p.soll, p.geliefert, p.leergut]), [['7801100', 3, 3, 2], ['SCHL', 1, 1, 0]]);
    assert.equal((await rufe('POST', '/', { ...LS, bestellId: B1, kundeNr: '10609' })).status, 201);
    const b = gespeichert[0];
    assert.equal(b.kundeNr, '10511', 'nicht der Kunde aus der Eingabe'); assert.equal(b.kundeAdresse, 'Dorfstr. 1, 83370 Seeon'); assert.equal(b.bestellId, B1);
    assert.deepEqual(b.positionen.map((p) => [p.artikelNr, p.soll, p.sollLeergut, p.geliefert]), [['7801100', 3, 2, 2], ['SCHL', 1, null, 0]]);
  });
});

test('Shop schreibt Leergut auch an Zubehör: Vorschlag 0, der Beleg lässt sich mit den Vorschlägen speichern', async () => {
  const best = bestellung({ items: [{ product_id: '7801100', quantity: 2, emptyReturn: 2 }, { product_id: 'SCHL', quantity: 1, emptyReturn: 1 }] });
  await mitServer({ best }, async (rufe, gespeichert) => {
    const v = (await rufe('GET', `/bestellung/${B1}`)).daten;
    assert.deepEqual(v.positionen.map((p) => p.leergut), [2, 0]);
    assert.equal((await rufe('POST', '/', { ...LS, bestellId: B1, positionen: v.positionen })).status, 201);
    assert.equal(gespeichert[0].positionen[1].sollLeergut, null);
  });
});

test('Bestellung nicht offen (Tour, Vermerk, Beleg, storniert, weg) → kein Beleg; derselbe Vorgang noch einmal → dieselbe Nummer', async () => {
  const faelle = [
    [{ touren: new Map([[B1, { id: 7, bezeichnung: 'Tour 29', datum: '2026-12-28' }]]) }, 409, /Tour 29/],
    [{ vermerke: new Map([[B1, { vermerk: 'ausgeliefert' }]]) }, 409, /schon ausgeliefert/],
    [{ vermerke: plan.vermerkeAus([], [{ bestell_id: B1, ls_nummer: 'LS-BUERO-0007' }]) }, 409, /LS-BUERO-0007/],
    [{ best: bestellung({ status: 'cancelled' }) }, 409, /storniert/],
    [{ best: null }, 404, /nicht gefunden/],
  ];
  for (const [o, status, text] of faelle) {
    await mitServer(o, async (rufe, gespeichert) => {
      const r = await rufe('POST', '/', { ...LS, bestellId: B1 });
      assert.equal(r.status, status); assert.match(r.daten.error, text); assert.equal(gespeichert.length, 0);
    });
  }
  await mitServer({}, async (rufe, gespeichert) => {
    assert.equal((await rufe('POST', '/', LS)).status, 201);
    const gleich = await rufe('POST', '/', LS);
    assert.equal(gleich.status, 200); assert.equal(gleich.daten.nummer, 'LS-BUERO-0001');
    // Antwort verloren, dann geändert: nie still verwerfen
    for (const x of [{ positionen: [{ artikelNr: '7801100', geliefert: 5, leergut: 1 }] }, { lagerOrtId: 4 }, { kundeNr: '10609' }, { empfaenger: 'X' }]) {
      const r = await rufe('POST', '/', { ...LS, ...x });
      assert.equal(r.status, 409); assert.equal(r.daten.code, 'vorgang_gespeichert'); assert.match(r.daten.error, /LS-BUERO-0001/);
    }
    assert.equal(gespeichert.length, 1);
  });
});

test('Disposition: Beleg vom PC geht vor den Vermerk von Hand', () => {
  const vermerke = plan.vermerkeAus([{ bestell_id: B1, vermerk: 'offen', von: 'x', am: null }], [{ bestell_id: B1, ls_nummer: 'LS-BUERO-0001', verkaeufer: 'Klaus', erstellt_am: new Date(JETZT) }]);
  assert.equal(plan.istOffen(bestellung(), new Set(), { vermerke }), false);
  assert.deepEqual(plan.dispoStatus(bestellung(), new Map(), { vermerke }), { status: 'ausgeliefert', von: 'Klaus', am: new Date(JETZT).toISOString(), beleg: 'LS-BUERO-0001' });
  assert.equal(plan.dispoStatus(bestellung(), new Map([[B1, { id: 7 }]]), { vermerke }).beleg, 'LS-BUERO-0001', 'Tablet hat nachgereicht: Büro sieht beides');
});

test('Warenwirtschaft: bucht vom gewählten Lagerort, auch ohne Tour; Lieferschein mit Flaschenkonto des Kunden', () => {
  const orte = [{ ...ORTE[0] }, { ...ORTE[1], gezaehlt_am: '2026-12-01' }, { id: 9, name: 'Beim Kunden', schluessel: 'beim-kunden', art: 'zaehler', aktiv: 1 }];
  const kontext = kontextAus(orte, { standardLagerId: '3' });
  const artikel = { 7801100: { id: 1, ...ARTIKEL[0] }, 7801200: { id: 2, ...ARTIKEL[1] } };
  const buche = (x) => abgleichBeleg({
    beleg: { ls_nummer: 'LS-BUERO-0001', belegart: 'LS', geraet_id: 1, tour_id: null, kunde_nr: '10511', erstellt_am: '2026-12-28', storniert_am: null, lager_ort_id: 4, ...x },
    positionen: [{ artikel_nr: '7801100', geliefert: 2, leergut: 1 }], artikel, kontext, ist: [],
  });
  const zeilen = (r) => r.zeilen.map((z) => [z.lagerOrtId, z.zustand, z.menge]);
  assert.deepEqual(zeilen(buche({})), [[4, 'voll', -2], [4, 'leer', 1], [9, 'leer', 1]]);
  assert.deepEqual(zeilen(buche({ belegart: 'BV' })), [[4, 'voll', -2], [4, 'leer', 1]], 'nicht das Standard-Lager');
  assert.match(buche({ lager_ort_id: 77 }).grund, /existiert nicht mehr/);
});

test('Storno: Barverkauf vom PC am selben Tag, vom Tablet nie im Büro', () => {
  const bv = { belegart: 'BV', geraet_rolle: 'buero', erstellt_am: new Date(JETZT), storniert_am: null };
  assert.equal(stornoSperrgrund(bv, JETZT + 3600e3), null);
  assert.match(stornoSperrgrund(bv, JETZT + 24 * 3600e3), /am Tag des Verkaufs/);
  assert.match(stornoSperrgrund({ ...bv, geraet_rolle: 'lager' }, JETZT), /Nur Lieferscheine/);
  assert.match(sperrgrund(bv, JETZT), /Nur Lieferscheine/, 'korrigieren bleibt gesperrt');
});

test('Storno (#737): Quittung von der Tour am selben Tag im Büro, auch vom Notfall-Handy; nicht zweimal, nicht korrigierbar', () => {
  for (const rolle of ['tablet', 'notfall']) {
    const q = { belegart: 'BV', geraet_rolle: rolle, tour_id: 29, erstellt_am: new Date(JETZT), storniert_am: null };
    assert.equal(stornoSperrgrund(q, JETZT + 3600e3), null, rolle);
    assert.match(stornoSperrgrund(q, JETZT + 24 * 3600e3), /Eine Quittung .* am Tag des Verkaufs/);
    assert.match(stornoSperrgrund({ ...q, storniert_am: new Date(JETZT) }, JETZT), /ist storniert/);
    assert.match(sperrgrund(q, JETZT), /Nur Lieferscheine/);
  }
});

test('Lexware: Knopf sofort frei, Text ohne Unterschrift; Barverkauf heißt Barverkauf, auch in der Sammelmail', () => {
  const ls = { belegart: 'LS', geraet_rolle: 'buero', ls_nummer: 'LS-BUERO-0001', erstellt_am: new Date(JETZT), unterzeichner: 'Hr. Maier', verkaeufer: 'Klaus Parzinger' };
  assert.deepEqual(belegSperren(ls, JETZT), []);
  const t = texte({ beleg: ls, bestellung: null });
  assert.match(t.einleitung, /^Abholung am Lager, Beleg LS-BUERO-0001 vom 28\.12\.2026\nAusgegeben von: Klaus Parzinger$/);
  assert.equal(t.bemerkung, 'Abgeholt von Hr. Maier.');
  const bv = { ...ls, belegart: 'BV', ls_nummer: 'BV-BUERO-0001', amTag: true, positionen: [] };
  assert.equal(artName(bv), 'Barverkauf'); assert.equal(istQuittung(bv), false);
  const html = mailHtml({ tag: '2026-12-28', belege: [bv] });
  assert.match(html, /Barverkäufe vom PC/); assert.doesNotMatch(html, /Quittungen von den Touren/);
});

test('Büro-Gerät lässt sich nicht koppeln; Beleg zeigt Lagerort und ob er stornierbar ist', async () => {
  const app = express();
  app.use(express.json());
  app.use('/g', erstelleGeraeteRouter({ store: { geraetNachId: async () => ({ id: 1, kennung: 'BUERO', rolle: 'buero' }) } }));
  app.use('/b', erstelleBelegeRouter({ uhr: () => JETZT, store: { detail: async () => ({
    ls_nummer: 'BV-BUERO-0001', belegart: 'BV', geraet_rolle: 'buero', erstellt_am: new Date(JETZT), kunde_name: 'X', lager_ort_id: 3, lager_ort_name: 'Hemhof', positionen: [], ereignisse: [], korrekturen: [] }) } }));
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  try {
    const k = await fetch(`${url}/g/1/kopplungscode`, { method: 'POST' });
    assert.equal(k.status, 409); assert.equal((await k.json()).code, 'nicht_koppelbar');
    const b = await (await fetch(`${url}/b/BV-BUERO-0001`)).json();
    assert.equal(b.lagerort, 'Hemhof'); assert.equal(b.stornierbar.moeglich, true); assert.equal(b.aenderbar.moeglich, false);
  } finally { s.close(); }
});
