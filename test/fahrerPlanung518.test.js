/** #518: Tourplanung im Büro – Fachregeln und Router ohne Datenbank (Speicher im RAM). */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { FahrerFehler } = require('../src/services/fahrerKrypto');
const plan = require('../src/services/fahrerPlanung');
const { erstellePlanungRouter } = require('../src/routes/api/fahrer/planung');

const B1 = '11111111-aaaa-bbbb-cccc-000000000001';
const B2 = '22222222-aaaa-bbbb-cccc-000000000002';
const bestellung = (id, extra = {}) => ({
  id, status: 'active', done: false, ser_status: null, lexware_customer_number: '10001', customer_name: 'Gasthof Rosenheim',
  delivery_strasse: 'Hauptstr. 1', delivery_plz: '83022', delivery_ort: 'Rosenheim', delivery_time_to: '11:00:00', delivery_note: 'Hintereingang',
  items: [{ product_id: '7801200', quantity: 2 }, { product_id: 'a0b1c2d3-1111-2222-3333-444455556666', articleNumber: '7801100', quantity: 1 }], ...extra,
});

test('Statuswechsel: freigeben nur aus Entwurf, Storno auch unterwegs, Beenden nur unterwegs', () => {
  assert.equal(plan.wechsel('freigeben', { status: 'entwurf' }), 'freigegeben');
  assert.equal(plan.wechsel('stornieren', { status: 'unterwegs' }), 'storniert');
  assert.equal(plan.wechsel('beenden', { status: 'unterwegs' }), 'beendet');
  assert.throws(() => plan.wechsel('freigeben', { status: 'freigegeben' }), (e) => e.code === 'status_unpassend');
  assert.throws(() => plan.wechsel('beenden', { status: 'freigegeben' }), (e) => e.code === 'status_unpassend');
  assert.throws(() => plan.wechsel('stornieren', { status: 'beendet' }), (e) => e.code === 'status_unpassend');
});

test('offen (#732): nicht storniert, nicht belegt; done und ser_status aus dem Shop entscheiden nichts', () => {
  const belegt = new Set([B2]);
  assert.equal(plan.istOffen(bestellung(B1), belegt), true);
  assert.equal(plan.istOffen(bestellung(B1, { status: 'cancelled' }), belegt), false);
  assert.equal(plan.istOffen(bestellung(B2), belegt), false);
  const ausgeliefert = { vermerke: new Map([[B1, { vermerk: 'ausgeliefert' }]]) };
  for (const done of [false, true]) {
    for (const ser_status of [null, 'pending', 'ok', 'err', 'upload_error']) {
      const x = { done, ser_status };
      assert.equal(plan.istOffen(bestellung(B1, x), belegt), true, JSON.stringify(x));
      assert.equal(plan.istOffen(bestellung(B1, { ...x, status: 'cancelled' }), belegt), false, 'storniert');
      assert.equal(plan.istOffen(bestellung(B2, x), belegt), false, 'in einer Tour');
      assert.equal(plan.istOffen(bestellung(B1, x), belegt, ausgeliefert), false, 'als ausgeliefert vermerkt');
    }
  }
  assert.equal(plan.bestellAnsicht(bestellung(B1, { ser_status: 'err' })).serAbgelehnt, true);
});

test('Stopp aus Bestellung: Kopie, UUID-Position über articleNumber, Lieferzeit', () => {
  const s = plan.stoppAusBestellung(bestellung(B1, { delivery_note: '[Mobile] Klingeln' }));
  assert.equal(s.kundeNr, '10001');
  assert.equal(s.kundeAdresse, 'Hauptstr. 1, 83022 Rosenheim');
  assert.equal(s.lieferzeit, 'bis 11:00 Uhr');
  assert.equal(s.hinweise, 'Klingeln');
  assert.deepEqual(s.positionen, [{ artikelNr: '7801200', soll: 2, leergut: null }, { artikelNr: '7801100', soll: 1, leergut: null }]);
});

test('Stopp aus Bestellung (#614): 0 Vollgut mit Leergut bleibt als Position, Leergut aus emptyReturn', () => {
  const s = plan.stoppAusBestellung(bestellung(B1, { items: [
    { product_id: '7801100', quantity: 1, emptyReturn: 0 },
    { product_id: '7801300', quantity: 0, emptyReturn: 2 },
    { product_id: '7801200', quantity: 0, emptyReturn: 0 },
  ] }));
  assert.deepEqual(s.positionen, [{ artikelNr: '7801100', soll: 1, leergut: 0 }, { artikelNr: '7801300', soll: 0, leergut: 2 }]);
});

test('Stopp aus Bestellung: ohne Kundennummer, ohne Positionen, Position ohne Artikel werden abgelehnt', () => {
  assert.throws(() => plan.stoppAusBestellung(bestellung(B1, { lexware_customer_number: null, customer_number: null })), (e) => e.code === 'kunde_ohne_nummer');
  assert.throws(() => plan.stoppAusBestellung(bestellung(B1, { items: [] })), (e) => e.code === 'bestellung_leer');
  assert.throws(() => plan.stoppAusBestellung(bestellung(B1, { items: [{ quantity: 1 }] })), (e) => e.code === 'position_ohne_artikel');
});

test('Löschen nur bei leerer oder stornierter Tour', () => {
  plan.pruefeLoeschbar({ status: 'entwurf' }, 0);
  plan.pruefeLoeschbar({ status: 'storniert' }, 3);
  assert.throws(() => plan.pruefeLoeschbar({ status: 'entwurf' }, 1), (e) => e.code === 'tour_nicht_loeschbar');
});

// ── Router mit RAM-Store ──
let kundenTreffer = [{ name: 'Gasthof Rosenheim', lexware_customer_number: '10001', billing_zip: '83022', billing_city: 'Rosenheim' }, { name: 'Gasthof ohne Nummer' }, { company_name: 'x', customer_number: 'K5' }];
const kundenStamm = { 'cust-1': { billing_street: 'Salmering 1a', billing_zip: '83134', billing_city: 'Prutting' }, 'cust-2': { billing_street: 'Hauptstr. 5', billing_zip: '83022', billing_city: 'Rosenheim', shipping_street: 'Lager 3', shipping_zip: '83024', shipping_city: 'Rosenheim' } };
let touren; let stopps; let bestellungen; let naechsteId; let vorlagen; let ereignisse = []; let geliefert = [];
const lexwareBelegeJeTour = new Map(); // #644: Belege der Tour, die schon in Lexware stehen
const belegeJeTour = new Map(); // #625: Belege der Tour (dann nur stornieren)
let protokollZeilen = [];
let nachtragVerloren = false; // #727: jemand war schneller
let tauschStornoVerloren = false; // #737
let lagerorte = [];
const LAGERORTE = [ // #727
  { id: 10, name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-11-01T08:00:00Z' },
  { id: 11, name: 'Rimsting Tyczka', art: 'lieferant', ladebasis_id: 4, aktiv: 1, gezaehlt_am: null },
  { id: 20, name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-11-01T08:00:00Z' },
  { id: 21, name: 'Fahrzeug alt', art: 'fahrzeug', fahrzeug: 'RO-DR 99', aktiv: 0, gezaehlt_am: null },
  { id: 22, name: 'Anhänger', art: 'fahrzeug', fahrzeug: null, aktiv: 1, gezaehlt_am: null },
];
const geraete = [ // #544; Mitarbeiter 7 ist der Fahrer der Testtour
  { id: 2, kennung: 'HSEPP', rolle: 'notfall', employee_id: 7 }, { id: 3, kennung: 'HANNA', rolle: 'notfall', employee_id: 8 },
  { id: 1, kennung: 'T1', rolle: 'tablet', employee_id: null }, { id: 4, kennung: 'T2', rolle: 'tablet', employee_id: null },
];
const vermerke = new Map();
const aktive = () => new Set(stopps.filter((s) => s.sperre).map((s) => s.sperre));
const ramStore = {
  async touren() { return touren.map((t) => ({ ...t, stopps: stopps.filter((s) => s.tour_id === t.id).length, belege: belegeJeTour.get(t.id) || 0, tausche: ereignisse.filter((e) => e.tour_id === t.id && e.typ === 'stopp.tausch').length })); },
  async tourNachId(id) { const t = touren.find((x) => x.id === id); return t ? { ...t, stopps: stopps.filter((s) => s.tour_id === id).length, belege: belegeJeTour.get(id) || 0, tausche: ereignisse.filter((e) => e.tour_id === id && e.typ === 'stopp.tausch').length } : null; },
  async stopps(id) { return stopps.filter((s) => s.tour_id === id).sort((a, b) => a.reihenfolge - b.reihenfolge); },
  async legeAn(k) { const t = { id: naechsteId++, datum: k.datum, bezeichnung: k.bezeichnung, employee_id: k.employeeId, fahrzeug: k.fahrzeug, ladebasis_id: k.ladebasisId, status: 'entwurf', version: 1 }; touren.push(t); return t; },
  async aendereKopf(id, k) { const t = touren.find((x) => x.id === id); if (t.status !== 'entwurf') return false; Object.assign(t, { datum: k.datum, bezeichnung: k.bezeichnung, employee_id: k.employeeId, fahrzeug: k.fahrzeug, ladebasis_id: k.ladebasisId, version: t.version + 1 }); return true; },
  async trageFahrzeugNach({ tourId, fahrzeug, jetzt, von, grund }) {
    const t = touren.find((x) => x.id === tourId);
    if (nachtragVerloren || !['unterwegs', 'beendet'].includes(t.status) || t.fahrzeug) return false;
    Object.assign(t, { fahrzeug, version: t.version + 1 });
    protokollZeilen.push({ id: protokollZeilen.length + 1, tour_id: tourId, aktion: 'fahrzeug_nachgetragen', am: jetzt, von, grund });
    return true;
  },
  async tourGeraete() { return geraete; },
  async setzeGeraet({ tourId, vonGeraetId, nachGeraetId, jetzt, von, grund }) {
    const t = touren.find((x) => x.id === tourId);
    if (t.status !== 'unterwegs' || t.geraet_id !== vonGeraetId) return false;
    const kennung = (id) => geraete.find((g) => g.id === id)?.kennung;
    Object.assign(t, { geraet_id: nachGeraetId, geraet_kennung: kennung(nachGeraetId), uebergeben_am: jetzt, uebergeben_von_kennung: kennung(vonGeraetId), version: t.version + 1 });
    protokollZeilen.push({ id: protokollZeilen.length + 1, tour_id: tourId, aktion: 'uebergabe', am: jetzt, von, grund });
    return true;
  },
  async belegteBestellungen() { return aktive(); },
  async tourenZuBestellungen() { return new Map(stopps.filter((s) => s.sperre).map((s) => { const t = touren.find((x) => x.id === s.tour_id); return [s.sperre, { id: t.id, bezeichnung: t.bezeichnung, datum: t.datum }]; })); },
  async bestellVermerke() { return vermerke; },
  async setzeBestellVermerke(l, { von, jetzt }) { for (const e of l) { if (e.vermerk) vermerke.set(e.id, { vermerk: e.vermerk, von, am: jetzt }); else vermerke.delete(e.id); } },
  async geliefertJeArtikel() { return geliefert; },
  async zuladungen(id) { return ereignisse.filter((e) => e.tour_id === id && e.typ === 'tour.zugeladen' && e.status === 'ok'); },
  async tausche(id) { return ereignisse.filter((e) => e.tour_id === id && e.typ === 'stopp.tausch' && e.status === 'ok'); },
  async storniereTausch(id, tauschId, { am, von, grund }) { // #737
    const e = ereignisse.find((x) => x.tour_id === id && x.uuid === tauschId);
    if (tauschStornoVerloren || !e || e.storno) return false;
    e.storno = JSON.stringify({ zeit: am.toISOString(), tausch_id: tauschId, von, grund });
    return true;
  },
  async unbekannteArtikel(nr) { return nr.filter((n) => n === 'XXX'); },
  // #607: ADR-Angaben nur für 7801200 (Propan 11 kg), 7801100 hat keine
  async artikelFuerLadeliste() { return { 7801200: { artikel_nr: '7801200', bezeichnung: 'Propan 11 kg', ggvs_faktor: 3, fuellmenge: 11, fuellmenge_einheit: 'kg', pfand_artikel_nr: 'P1' }, P1: { artikel_nr: 'P1', bezeichnung: 'Pfand 11 kg' }, 7801100: { artikel_nr: '7801100', bezeichnung: 'ohne ADR' } }; },
  async fuegeStoppHinzu(tourId, s) {
    if (aktive().has(s.bestellId)) throw new FahrerFehler(409, 'bestellung_belegt', 'belegt');
    const id = naechsteId++;
    stopps.push({ id, tour_id: tourId, reihenfolge: stopps.filter((x) => x.tour_id === tourId).length + 1, auftrag_ref: s.auftragRef, bestell_id: s.bestellId, sperre: s.bestellId, kunde_adresse: s.kundeAdresse, kunde_nr: s.kundeNr, kunde_name: s.kundeName, positionen: s.positionen });
    touren.find((t) => t.id === tourId).version += 1;
    return id;
  },
  async entferneStopp(tourId, stoppId) { stopps = stopps.filter((s) => s.id !== stoppId); },
  async aendereStopp(tourId, stoppId, w) { Object.assign(stopps.find((s) => s.id === stoppId), { lieferzeit: w.lieferzeit, hinweise: w.hinweise, kunde_adresse: w.kundeAdresse }); },
  async sortiere(tourId, ids) { ids.forEach((id, i) => { stopps.find((s) => s.id === id).reihenfolge = i + 1; }); },
  async setzeStatus(id, aktion, von, nach, jetzt, protokoll) {
    const t = touren.find((x) => x.id === id);
    if (!von.includes(t.status)) return false;
    if (protokoll) protokollZeilen.push({ id: protokollZeilen.length + 1, tour_id: id, aktion, am: jetzt, ...protokoll });
    t.status = nach; t.version += 1;
    if (nach === 'storniert') stopps.filter((s) => s.tour_id === id).forEach((s) => { s.sperre = null; });
    return true;
  },
  async setzeBueroCheck(id, { von, jetzt }) { const t = touren.find((x) => x.id === id); if (t.status !== 'beendet' || t.buero_check_am) return false; Object.assign(t, { buero_check_am: jetzt, buero_check_von: von }); return true; },
  async lexwareBelege(id) { return lexwareBelegeJeTour.get(id) || 0; },
  async loescheBueroCheck(id) { const t = touren.find((x) => x.id === id); if (!t.buero_check_am) return false; Object.assign(t, { buero_check_am: null, buero_check_von: null }); return true; },
  async loesche(id, protokoll) {
    if (belegeJeTour.get(id)) return false;
    touren = touren.filter((t) => t.id !== id);
    if (protokoll) protokollZeilen.push({ id: protokollZeilen.length + 1, tour_id: id, aktion: 'geloescht', ...protokoll });
    return true;
  },
  async protokolliere(id, e) { protokollZeilen.push({ id: protokollZeilen.length + 1, tour_id: id, ...e }); },
  async protokoll(id) { return protokollZeilen.filter((z) => z.tour_id === id); },
  async vorlagen() { return vorlagen; },
  async vorlageNachId(id) { return vorlagen.find((v) => v.id === id) || null; },
  async speichereVorlage(id, v) {
    if (vorlagen.some((x) => x.name === v.name && x.id !== id)) throw new FahrerFehler(409, 'name_vergeben', 'doppelt');
    const neu = { id: id ?? naechsteId++, name: v.name, employee_id: v.employeeId, fahrzeug: v.fahrzeug, ladebasis_id: v.ladebasisId, kunden: v.kunden.map((k) => ({ kunde_nr: k.kundeNr, kunde_name: k.kundeName, lieferzeit: k.lieferzeit, hinweise: k.hinweise })) };
    vorlagen = id == null ? [...vorlagen, neu] : vorlagen.map((x) => (x.id === id ? neu : x));
    return neu.id;
  },
  async loescheVorlage(id) { const n = vorlagen.length; vorlagen = vorlagen.filter((v) => v.id !== id); return vorlagen.length < n; },
};

let server; let basis;
const einstellungWerte = new Map();
const ramEinstellungen = { lesen: async (k) => einstellungWerte.get(k) ?? null, setzen: async (k, w) => { einstellungWerte.set(k, w); } };
beforeEach(() => {
  einstellungWerte.clear(); vermerke.clear();
  naechsteId = 100; touren = []; stopps = []; vorlagen = []; protokollZeilen = [];
  nachtragVerloren = false; lagerorte = LAGERORTE.map((o) => ({ ...o }));
  bestellungen = [bestellung(B1), bestellung(B2, { customer_name: 'Zweiter' })];
});
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/fahrer-touren', erstellePlanungRouter({ store: ramStore, holeBestellungen: async () => bestellungen, holeKunde: async (id) => kundenStamm[id] || null, holeKundenstamm: async () => [{ id: '10001', name: 'Gasthof Rosenheim', telefon: '08031-12345', barzahler: true }], holeBarzahler: async () => new Map([['10001', true]]), sucheKunden: async (q) => kundenTreffer.filter((c) => (c.name || '').toLowerCase().includes(q.toLowerCase())), einstellungen: ramEinstellungen, holeLagerorte: async () => lagerorte, uhr: () => Date.parse('2026-11-18T10:00:00Z') }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  basis = `http://127.0.0.1:${server.address().port}/api/fahrer-touren`;
});
after(() => server.close());
const rufe = async (m, p, body) => {
  const r = await fetch(basis + p, { method: m, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, daten: await r.json() };
};
const neueTour = async (extra = { fahrzeug: 'RO-DR 101', ladebasisId: 3 }) => (await rufe('POST', '', { datum: '2026-11-18', bezeichnung: 'Montag Rosenheim', employeeId: 7, ...extra })).daten;

test('Anlegen prüft Pflichtfelder', async () => {
  assert.equal((await rufe('POST', '', { datum: '18.11.2026', bezeichnung: 'x', employeeId: 7 })).status, 400);
  assert.equal((await rufe('POST', '', { datum: '2026-11-18', bezeichnung: '', employeeId: 7 })).status, 400);
  assert.equal((await rufe('POST', '', { datum: '2026-11-18', bezeichnung: 'x' })).status, 400);
  assert.equal((await neueTour()).status, 'entwurf');
});

test('Ablauf: Bestellungen zuordnen, belegte verschwinden aus „offen“, Doppelbelegung abgelehnt, Storno gibt frei', async () => {
  const t = await neueTour();
  assert.equal((await rufe('GET', '/offene-bestellungen')).daten.length, 2);
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] })).status, 201);
  assert.deepEqual((await rufe('GET', '/offene-bestellungen')).daten.map((b) => b.id), [B2]);
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] })).daten.code, 'bestellung_nicht_offen');
  assert.equal((await rufe('POST', `/${t.id}/freigeben`)).daten.status, 'freigegeben');
  assert.equal((await rufe('POST', `/${t.id}/stornieren`)).daten.code, 'grund_fehlt', 'Storno ohne Begründung abgelehnt (#625)');
  assert.equal((await rufe('POST', `/${t.id}/stornieren`, { grund: 'Fahrer krank' })).daten.status, 'storniert');
  assert.equal((await rufe('GET', '/offene-bestellungen')).daten.length, 2);
});

test('Auswahl ist alles oder nichts: eine nicht offene Bestellung lässt keinen Stopp entstehen', async () => {
  const t = await neueTour();
  const r = await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1, 'gibt-es-nicht'] });
  assert.equal(r.status, 409);
  assert.equal(stopps.length, 0);
});

test('Freigeben: leere Tour geht nicht; freigegebene Tour ist gesperrt, zurück in den Entwurf geht', async () => {
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/freigeben`)).daten.code, 'tour_leer');
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  await rufe('POST', `/${t.id}/freigeben`);
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B2] })).daten.code, 'tour_gesperrt');
  assert.equal((await rufe('PATCH', `/${t.id}`, { bezeichnung: 'neu' })).status, 409);
  assert.equal((await rufe('POST', `/${t.id}/zurueck`)).daten.status, 'entwurf');
});

test('Reihenfolge, Entfernen und Löschen', async () => {
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1, B2] });
  const [a, b] = (await rufe('GET', `/${t.id}`)).daten.stoppListe.map((s) => s.id);
  assert.equal((await rufe('PUT', `/${t.id}/reihenfolge`, { stoppIds: [b, a] })).status, 200);
  assert.deepEqual((await rufe('GET', `/${t.id}`)).daten.stoppListe.map((s) => s.id), [b, a]);
  assert.equal((await rufe('PUT', `/${t.id}/reihenfolge`, { stoppIds: [a, a] })).status, 400);
  assert.equal((await rufe('DELETE', `/${t.id}`)).daten.code, 'tour_nicht_loeschbar');
  await rufe('DELETE', `/${t.id}/stopps/${a}`);
  await rufe('DELETE', `/${t.id}/stopps/${b}`);
  assert.equal((await rufe('DELETE', `/${t.id}`)).status, 200);
});

test('Tour im Büro beenden nur, wenn sie unterwegs ist', async () => {
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/beenden`)).status, 409);
  touren[0].status = 'unterwegs';
  assert.equal((await rufe('POST', `/${t.id}/beenden`)).daten.status, 'beendet');
});

// ── Vorlagen (#518) ──
const B3 = '33333333-aaaa-bbbb-cccc-000000000003';

test('Vorlagen-Logik: Kunden in Vorlagenreihenfolge, mehrere Bestellungen nach Alter, Lücken und Fehler werden gemeldet', () => {
  const kunden = [
    { kunde_nr: '20002', kunde_name: 'Zweiter', lieferzeit: 'vormittags', hinweise: 'Tor B' },
    { kunde_nr: '10001', kunde_name: 'Gasthof Rosenheim', lieferzeit: null, hinweise: null },
    { kunde_nr: '30003', kunde_name: 'Ohne Bestellung', lieferzeit: null, hinweise: null },
  ];
  const offen = [
    bestellung(B1, { created_at: '2026-11-10T08:00:00Z' }),
    bestellung(B2, { lexware_customer_number: '20002', delivery_time_to: null, delivery_note: null, created_at: '2026-11-11T08:00:00Z' }),
    bestellung(B3, { created_at: '2026-11-09T08:00:00Z', items: [] }),
  ];
  const r = plan.stoppsAusVorlage(kunden, offen);
  assert.deepEqual(r.stopps.map((s) => s.bestellId), [B2, B1]);
  assert.equal(r.stopps[0].lieferzeit, 'vormittags');
  assert.equal(r.stopps[0].hinweise, 'Tor B');
  assert.equal(r.stopps[1].lieferzeit, 'bis 11:00 Uhr');
  assert.deepEqual(r.ohneBestellung.map((k) => k.kundeNr), ['30003']);
  assert.deepEqual(r.fehler.map((f) => [f.bestellId, f.grund.includes('keine Positionen')]), [[B3, true]]);
});

test('Vorlage aus Stopps: ein Eintrag je Kunde, erste Reihenfolge zählt', () => {
  const k = plan.vorlageKundenAusStopps([
    { kunde_nr: '2', kunde_name: 'B', lieferzeit: '8 Uhr' }, { kunde_nr: '1', kunde_name: 'A' }, { kunde_nr: '2', kunde_name: 'B' },
  ]);
  assert.deepEqual(k.map((x) => x.kundeNr), ['2', '1']);
  assert.equal(k[0].lieferzeit, '8 Uhr');
});

test('Vorlage anlegen, ändern, doppelter Name, doppelter Kunde, löschen', async () => {
  const kopf = { name: 'Montag Rosenheim', employeeId: 7, kunden: [{ kundeNr: '10001', kundeName: 'Gasthof' }] };
  const neu = await rufe('POST', '/vorlagen', kopf);
  assert.equal(neu.status, 201);
  assert.equal(neu.daten.kunden[0].kundeNr, '10001');
  assert.equal((await rufe('POST', '/vorlagen', kopf)).status, 409);
  assert.equal((await rufe('POST', '/vorlagen', { ...kopf, name: 'x', kunden: [{ kundeNr: '1', kundeName: 'a' }, { kundeNr: '1', kundeName: 'a' }] })).status, 400);
  assert.equal((await rufe('POST', '/vorlagen', { ...kopf, name: '' })).status, 400);
  assert.equal((await rufe('PUT', `/vorlagen/${neu.daten.id}`, { ...kopf, kunden: [] })).daten.kunden.length, 0);
  assert.equal((await rufe('PUT', '/vorlagen/9999', kopf)).status, 404);
  assert.equal((await rufe('DELETE', `/vorlagen/${neu.daten.id}`)).status, 200);
  assert.equal((await rufe('DELETE', `/vorlagen/${neu.daten.id}`)).status, 404);
});

test('Tour aus Vorlage: übernimmt offene Bestellungen der Stammkunden, meldet Kunden ohne Bestellung', async () => {
  const v = (await rufe('POST', '/vorlagen', {
    name: 'Standard', employeeId: 7, fahrzeug: 'RO-DR 101',
    kunden: [{ kundeNr: '10001', kundeName: 'Gasthof' }, { kundeNr: '99999', kundeName: 'Nichts offen' }],
  })).daten;
  const r = await rufe('POST', '/aus-vorlage', { vorlageId: v.id, datum: '2026-11-23' });
  assert.equal(r.status, 201);
  assert.equal(r.daten.tour.bezeichnung, 'Standard');
  assert.equal(r.daten.tour.fahrzeug, 'RO-DR 101');
  assert.equal(r.daten.uebernommen, 2);
  assert.deepEqual(r.daten.ohneBestellung.map((k) => k.kundeNr), ['99999']);
  // Zweiter Lauf: die Bestellungen stecken schon in der ersten Tour
  const r2 = await rufe('POST', '/aus-vorlage', { vorlageId: v.id, datum: '2026-11-30' });
  assert.equal(r2.daten.uebernommen, 0);
  assert.equal(r2.daten.ohneBestellung.length, 2);
  assert.equal((await rufe('POST', '/aus-vorlage', { vorlageId: v.id, datum: 'morgen' })).status, 400);
  assert.equal((await rufe('POST', '/aus-vorlage', { vorlageId: 9999, datum: '2026-11-23' })).status, 404);
});

test('Vorlage aus Tour speichern: braucht Stopps', async () => {
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/als-vorlage`, { name: 'Neu' })).daten.code, 'tour_leer');
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B2, B1] });
  const v = await rufe('POST', `/${t.id}/als-vorlage`, { name: 'Neu' });
  assert.equal(v.status, 201);
  assert.deepEqual(v.daten.kunden.map((k) => k.kundeNr), ['10001']);
  assert.equal(v.daten.employeeId, 7);
});

test('Kundensuche: ab 2 Zeichen, Kunden ohne Nummer fallen raus, Ort kommt mit', async () => {
  assert.deepEqual((await rufe('GET', '/kunden?q=g')).daten, []);
  const r = await rufe('GET', '/kunden?q=gasthof');
  assert.deepEqual(r.daten, [{ kundeNr: '10001', kundeName: 'Gasthof Rosenheim', ort: '83022 Rosenheim' }]);
  assert.equal(plan.kundeAnsicht({ company_name: 'x', customer_number: 'K5' }).kundeName, 'x');
  assert.equal(plan.kundeAnsicht({ name: 'ohne' }), null);
});

test('Artikelnummer: Lexware-Präfix RG- entfällt, auch bei UUID-Positionen; T-Nummern bleiben', () => {
  assert.equal(plan.artikelNr({ product_id: 'RG-7801200' }), '7801200');
  assert.equal(plan.artikelNr({ product_id: 'RG-T039' }), 'T039');
  assert.equal(plan.artikelNr({ product_id: 'a0b1c2d3-1111-2222-3333-444455556666', articleNumber: 'RG-7801100' }), '7801100');
  assert.equal(plan.artikelNr({ product_id: '7801200' }), '7801200');
  assert.equal(plan.artikelNr({ product_id: 'RG-' }), null);
  assert.equal(plan.artikelNr({}), null);
});

// ── Sperre nach Tourende (#518) ──
test('Nach Tourende werden nur Stopps ohne Lieferung frei (offen, nicht angetroffen); beliefert bleibt belegt', async () => {
  const { gibNichtGelieferteFrei } = require('../src/services/fahrerTouren');
  const aufrufe = [];
  await gibNichtGelieferteFrei({ execute: async (sql, params) => { aufrufe.push({ sql, params }); } }, 6);
  assert.equal(aufrufe.length, 1);
  assert.match(aufrufe[0].sql, /SET bestell_sperre = NULL/);
  assert.match(aufrufe[0].sql, /status IN \('offen', 'nicht_angetroffen'\)/);
  assert.doesNotMatch(aufrufe[0].sql, /beliefert/);
  assert.deepEqual(aufrufe[0].params, [6]);
});

test('Adresse: Lieferadresse der Bestellung, sonst Lieferadresse am Kunden, sonst Hauptadresse, sonst PLZ/Ort der Bestellung', () => {
  const k = kundenStamm['cust-1']; const k2 = kundenStamm['cust-2'];
  assert.equal(plan.lieferadresse({ delivery_strasse: 'Weg 1', delivery_plz: '83000', delivery_ort: 'X', kunde: k }), 'Weg 1, 83000 X');
  assert.equal(plan.lieferadresse({ kunde: k2 }), 'Lager 3, 83024 Rosenheim');
  assert.equal(plan.lieferadresse({ kunde: k }), 'Salmering 1a, 83134 Prutting');
  assert.equal(plan.lieferadresse({ billing_zip: '83134', billing_city: 'Prutting' }), '83134 Prutting');
  assert.equal(plan.lieferadresse({}), null);
});

test('Adresse aus dem Kundenstamm: Liste, Zuordnung zur Tour und Tour aus Vorlage', async () => {
  bestellungen = [bestellung(B1, { customer_id: 'cust-1', delivery_strasse: null, delivery_plz: null, delivery_ort: null }), bestellung(B2, { customer_id: 'unbekannt', delivery_strasse: null, delivery_plz: null, delivery_ort: null, lexware_customer_number: '20002' })];
  const liste = (await rufe('GET', '/offene-bestellungen')).daten;
  assert.equal(liste.find((b) => b.id === B1).adresse, 'Salmering 1a, 83134 Prutting');
  assert.equal(liste.find((b) => b.id === B2).adresse, null);
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  assert.equal((await rufe('GET', `/${t.id}`)).daten.stoppListe[0].adresse, 'Salmering 1a, 83134 Prutting');
  const v = (await rufe('POST', '/vorlagen', { name: 'A', employeeId: 7, kunden: [{ kundeNr: '20002', kundeName: 'Zweiter' }] })).daten;
  const r = await rufe('POST', '/aus-vorlage', { vorlageId: v.id, datum: '2026-11-24' });
  assert.equal(r.daten.uebernommen, 1);
});

test('Adresse (#579): Hinweis bei fehlender Adresse oder ohne Straße, im Entwurf von Hand nachtragbar', async () => {
  bestellungen = [bestellung(B1, { customer_id: 'unbekannt', delivery_strasse: null, delivery_plz: null, delivery_ort: null, billing_zip: '83134', billing_city: 'Prutting' })];
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  let s = (await rufe('GET', `/${t.id}`)).daten.stoppListe[0];
  assert.deepEqual([s.adresse, s.adresseHinweis], ['83134 Prutting', 'ohne_strasse']);
  await rufe('PATCH', `/${t.id}/stopps/${s.id}`, { hinweise: 'Hof hinten' });
  s = (await rufe('GET', `/${t.id}`)).daten.stoppListe[0];
  assert.equal(s.adresse, '83134 Prutting', 'ohne Feld adresse bleibt sie');
  await rufe('PATCH', `/${t.id}/stopps/${s.id}`, { adresse: ' Salmering 1a, 83134 Prutting ' });
  s = (await rufe('GET', `/${t.id}`)).daten.stoppListe[0];
  assert.deepEqual([s.adresse, s.adresseHinweis, s.hinweise], ['Salmering 1a, 83134 Prutting', null, 'Hof hinten']);
  await rufe('PATCH', `/${t.id}/stopps/${s.id}`, { adresse: '' });
  assert.equal((await rufe('GET', `/${t.id}`)).daten.stoppListe[0].adresseHinweis, 'fehlt');
});

test('Zuladungen (#639): gebuchte Ereignisse der Tour, 404 bei unbekannter Tour', async () => {
  const t = await neueTour();
  assert.deepEqual((await rufe('GET', `/${t.id}/zuladungen`)).daten, { zuladungen: [], summe: [], zugeladenGesamt: 0, leergutAbGesamt: 0 });
  const payload = JSON.stringify({ tour_id: String(t.id), zugeladen_am: '2026-11-18T09:30:00.000Z', adr_punkte: 66, positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 6, leergutAb: 4 }] });
  ereignisse = [
    { uuid: 'u1', tour_id: t.id, typ: 'tour.zugeladen', status: 'ok', geraet_kennung: 'T1', markierung: null, payload },
    { uuid: 'u2', tour_id: t.id, typ: 'tour.zugeladen', status: 'fehler', payload },
    { uuid: 'u3', tour_id: t.id + 1000, typ: 'tour.zugeladen', status: 'ok', payload },
  ];
  try {
    const z = (await rufe('GET', `/${t.id}/zuladungen`)).daten;
    assert.equal(z.zuladungen.length, 1);
    assert.deepEqual(z.zuladungen[0], { id: 'u1', zeit: '2026-11-18T09:30:00.000Z', geraet: 'T1', markierung: null, adrPunkte: 66, positionen: [{ artikelNr: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 6, leergutAb: 4 }] });
    assert.equal(z.zugeladenGesamt, 6);
    assert.equal(z.leergutAbGesamt, 4);
    assert.equal((await rufe('GET', '/99999/zuladungen')).status, 404);
  } finally { ereignisse = []; }
});

test('Tausch (#734): eigene Liste mit Tauschbeleg, Stopp „nur Tausch“ statt „Beleg fehlt“, Tour nicht löschbar', async () => {
  const t = await neueTour();
  assert.deepEqual((await rufe('GET', `/${t.id}/tausche`)).daten, { tausche: [], summe: [], vollGesamt: 0, defektGesamt: 0 });
  const s = stopps.find((x) => x.tour_id === t.id) || (stopps.push({ id: 9001, tour_id: t.id, reihenfolge: 1, kunde_nr: '10001', kunde_name: 'Mekan 61', positionen: [] }), stopps.at(-1));
  Object.assign(s, { status: 'beliefert', belege: 0, nurTausch: true });
  const payload = JSON.stringify({ getauscht_am: '2026-11-18T09:30:00.000Z', tb_nummer: 'TB-T1-0001', unterzeichner: 'Mekan', unterschrift_png: 'iVBO', positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', voll: 1, defekt: 2 }] });
  ereignisse = [
    { uuid: 'x1', tour_id: t.id, stopp_id: s.id, typ: 'stopp.tausch', status: 'ok', geraet_kennung: 'T1', payload },
    { uuid: 'x2', tour_id: t.id, stopp_id: s.id, typ: 'stopp.tausch', status: 'fehler', payload },
  ];
  try {
    const d = (await rufe('GET', `/${t.id}/tausche`)).daten;
    assert.deepEqual(d.tausche, [{ id: 'x1', zeit: '2026-11-18T09:30:00.000Z', stoppId: s.id, geraet: 'T1', markierung: null, tbNummer: 'TB-T1-0001', kundeNr: null, kundeName: null,
      unterzeichner: 'Mekan', unterschriftPng: 'iVBO', positionen: [{ artikelNr: '7801200', bezeichnung: 'Propan 11 kg', voll: 1, defekt: 2 }], storniert: null, stornierbar: d.tausche[0].stornierbar }]);
    const st = (await rufe('GET', `/${t.id}`)).daten.stoppListe.find((x) => x.id === s.id);
    assert.deepEqual([st.nurTausch, st.belegFehlt], [true, false]);
    assert.equal((await rufe('GET', `/${t.id}/bestand`)).daten.defektGesamt, 2);
    touren.find((x) => x.id === t.id).status = 'storniert';
    const weg = await rufe('DELETE', `/${t.id}`);
    assert.deepEqual([weg.status, weg.daten.code], [409, 'tour_hat_tausch']);
  } finally { ereignisse = []; }
});

test('Tausch stornieren (#737): nur mit Begründung, nur am selben Tag, nur einmal; bleibt sichtbar und zählt nicht mehr', async () => {
  const t = await neueTour();
  const jetzt = Date.parse('2026-11-18T10:00:00Z'); // wie die Uhr der Route
  const tausch = (uuid, zeit, voll, defekt) => ({ uuid, tour_id: t.id, stopp_id: null, typ: 'stopp.tausch', status: 'ok', geraet_kennung: 'T1',
    payload: JSON.stringify({ getauscht_am: new Date(zeit).toISOString(), positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', voll, defekt }] }) });
  ereignisse = [tausch('h1', jetzt, 1, 2), tausch('h2', jetzt, 1, 1), tausch('alt', jetzt - 24 * 3600e3, 3, 3)];
  const storno = (id, body) => rufe('POST', `/${t.id}/tausche/${id}/storno`, body);
  try {
    assert.deepEqual((await rufe('GET', `/${t.id}/tausche`)).daten.tausche.map((x) => x.stornierbar), [true, true, false]);
    assert.equal((await storno('h1', {})).daten.code, 'grund_fehlt');
    assert.equal((await storno('gibtsnicht', { grund: 'vertippt' })).status, 404);
    const spaet = await storno('alt', { grund: 'vertippt' });
    assert.deepEqual([spaet.status, spaet.daten.code], [409, 'nicht_stornierbar']);
    assert.equal((await storno('h1', { grund: ' falscher  Kunde ' })).status, 200);
    const d = (await rufe('GET', `/${t.id}/tausche`)).daten;
    assert.equal(d.tausche.length, 3, 'bleibt sichtbar');
    assert.equal(d.tausche[0].storniert.grund, 'falscher Kunde');
    assert.equal(d.tausche[0].stornierbar, false);
    assert.deepEqual([d.vollGesamt, d.defektGesamt], [4, 4], 'ohne den stornierten');
    assert.equal((await rufe('GET', `/${t.id}/bestand`)).daten.defektGesamt, 4);
    assert.equal((await storno('h1', { grund: 'nochmal' })).status, 409);
    tauschStornoVerloren = true;
    assert.equal((await storno('h2', { grund: 'jemand war schneller' })).status, 409);
  } finally { ereignisse = []; tauschStornoVerloren = false; }
});

test('Büro-Check (#639): nur an der beendeten Tour, nur einmal, lässt sich zurücknehmen', async () => {
  const t = await neueTour();
  assert.equal((await rufe('GET', `/${t.id}`)).daten.bueroCheck, null);
  const zuFrueh = await rufe('POST', `/${t.id}/buero-check`);
  assert.equal(zuFrueh.status, 409);
  assert.equal(zuFrueh.daten.code, 'status_unpassend');
  touren.find((x) => x.id === t.id).status = 'beendet';
  const ok = await rufe('POST', `/${t.id}/buero-check`);
  assert.equal(ok.status, 200);
  assert.equal(ok.daten.status, 'beendet', 'kein neuer Status, nur der Vermerk');
  assert.equal(ok.daten.bueroCheck.am, '2026-11-18T10:00:00.000Z');
  assert.equal((await rufe('GET', '/?von=2026-01-01&bis=2027-12-31')).daten.find((x) => x.id === t.id).bueroCheck.am, '2026-11-18T10:00:00.000Z');
  assert.equal((await rufe('POST', `/${t.id}/buero-check`)).daten.code, 'schon_geprueft');
  const weg = await rufe('DELETE', `/${t.id}/buero-check`);
  assert.equal(weg.status, 200);
  assert.equal(weg.daten.bueroCheck, null);
  assert.equal((await rufe('DELETE', `/${t.id}/buero-check`)).daten.code, 'nicht_geprueft');
  assert.equal((await rufe('POST', '/99999/buero-check')).status, 404);
});

test('Büro-Check (#644): bleibt, sobald ein Beleg der Tour als Lieferschein in Lexware steht', async () => {
  const t = await neueTour();
  touren.find((x) => x.id === t.id).status = 'beendet';
  assert.equal((await rufe('POST', `/${t.id}/buero-check`)).status, 200);
  lexwareBelegeJeTour.set(t.id, 2);
  try {
    const r = await rufe('DELETE', `/${t.id}/buero-check`);
    assert.equal(r.status, 409);
    assert.equal(r.daten.code, 'schon_in_lexware');
    assert.match(r.daten.error, /2 Belege dieser Tour stehen schon als Lieferschein in Lexware/);
    assert.ok((await rufe('GET', `/${t.id}`)).daten.bueroCheck, 'Büro-Check unverändert');
  } finally { lexwareBelegeJeTour.delete(t.id); }
});

test('Bestand (#639): Ladeliste plus Zuladung minus Belege, Punkte für das, was voll an Bord ist', async () => {
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  // B1: 2 × 7801200 (11 kg, Faktor 3). Vor dem Start: alles an Bord.
  let b = (await rufe('GET', `/${t.id}/bestand`)).daten;
  assert.equal(b.zeilen.find((x) => x.artikelNr === '7801200').voll, 2);
  assert.equal(b.punkte, 66);
  ereignisse = [{ uuid: 'u1', tour_id: t.id, typ: 'tour.zugeladen', status: 'ok', payload: JSON.stringify({ positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 4, leergutAb: 1 }] }) }];
  geliefert = [{ artikelNr: '7801200', bezeichnung: 'Propan 11 kg', geliefert: 3, leergut: 2 }];
  try {
    b = (await rufe('GET', `/${t.id}/bestand`)).daten;
    const z = b.zeilen.find((x) => x.artikelNr === '7801200');
    assert.deepEqual({ soll: z.soll, zugeladen: z.zugeladen, geladen: z.geladen, geliefert: z.geliefert, voll: z.voll, leergut: z.leergut, abgeladen: z.abgeladen, punkte: z.punkte },
      { soll: 2, zugeladen: 4, geladen: 6, geliefert: 3, voll: 3, leergut: 1, abgeladen: 1, punkte: 99 });
    assert.equal(b.punkte, 99);
    assert.equal(b.ueber, false);
    assert.equal((await rufe('GET', '/99999/bestand')).status, 404);
  } finally { ereignisse = []; geliefert = []; }
});

test('Ladeliste (#607): Punkte, Leergut und Hinweis an offenen Bestellungen ohne ADR-Daten', async () => {
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  const l = (await rufe('GET', `/${t.id}/ladeliste`)).daten;
  // B1: 2 × 7801200 (11 kg, Faktor 3) = 66 Punkte, 7801100 ohne ADR-Daten
  assert.equal(l.punkte, 66);
  assert.equal(l.ueber, false);
  assert.deepEqual(l.unvollstaendig, ['7801100']);
  assert.equal(l.leergutGesamt, 2);
  assert.equal((await rufe('GET', '/99999/ladeliste')).status, 404);
  // #686: A4-Ausdruck als HTML mit Telefon und Barzahler aus dem Kundenstamm
  const druck = await fetch(`${basis}/${t.id}/druck`);
  assert.equal(druck.status, 200);
  assert.match(druck.headers.get('content-type'), /text\/html/);
  const html = await druck.text();
  assert.match(html, /Ladeliste/);
  assert.match(html, /Gasthof Rosenheim/);
  assert.match(html, /08031-12345/);
  assert.match(html, /class="bar">Barzahler/);
  assert.equal((await fetch(`${basis}/99999/druck`)).status, 404);
  const offen = (await rufe('GET', '/offene-bestellungen')).daten;
  assert.deepEqual(offen[0].adrFehlt, ['7801100']);
});

test('Tour mit Belegen (#625): nur stornieren mit Begründung, nicht löschen; alles im Protokoll', async () => {
  const t = await neueTour();
  belegeJeTour.set(t.id, 2);
  try {
    assert.equal((await rufe('GET', `/${t.id}`)).daten.belege, 2);
    const weg = await rufe('DELETE', `/${t.id}`);
    assert.equal(weg.status, 409);
    assert.equal(weg.daten.code, 'tour_hat_belege');
    assert.equal((await rufe('POST', `/${t.id}/stornieren`, { grund: '  x ' })).daten.code, 'grund_fehlt');
    assert.equal((await rufe('POST', `/${t.id}/stornieren`, { grund: 'Kunde hat abgesagt,  Ware zurück im Lager' })).daten.status, 'storniert');
    assert.equal((await rufe('DELETE', `/${t.id}`)).daten.code, 'tour_hat_belege', 'auch storniert nicht löschbar');
    const p = (await rufe('GET', `/${t.id}/protokoll`)).daten;
    assert.equal(p.length, 1);
    assert.equal(p[0].aktion, 'stornieren');
    assert.equal(p[0].grund, 'Kunde hat abgesagt, Ware zurück im Lager');
    assert.ok(p[0].am);
  } finally { belegeJeTour.delete(t.id); }
  // ohne Belege: storniert lässt sich löschen, das Löschen steht im Protokoll
  assert.equal((await rufe('DELETE', `/${t.id}`)).status, 200);
  assert.ok(protokollZeilen.some((z) => z.tour_id === t.id && z.aktion === 'geloescht'));
});

test('stornoGrund (#625): Pflicht, Leerraum zusammengefasst, höchstens 500 Zeichen', () => {
  assert.throws(() => plan.stornoGrund(''), (e) => e.code === 'grund_fehlt');
  assert.throws(() => plan.stornoGrund(undefined), (e) => e.code === 'grund_fehlt');
  assert.equal(plan.stornoGrund(' a\n b '), 'a b');
  assert.equal(plan.stornoGrund('y'.repeat(600)).length, 500);
  assert.throws(() => plan.pruefeLoeschbar({ status: 'storniert' }, 0, 1), (e) => e.code === 'tour_hat_belege');
  assert.doesNotThrow(() => plan.pruefeLoeschbar({ status: 'storniert' }, 3, 0));
});

test('Stichtag (#682): abMs rechnet deutsche Zeit (Winter und Sommer), falsche Werte → null', () => {
  assert.equal(new Date(plan.abMs('2026-12-15T00:00')).toISOString(), '2026-12-14T23:00:00.000Z');
  assert.equal(new Date(plan.abMs('2027-07-01T06:30')).toISOString(), '2027-07-01T04:30:00.000Z');
  assert.equal(plan.abMs(''), null);
  assert.equal(plan.abMs('15.12.2026'), null);
});

test('Stichtag (#682): ältere Bestellungen sind nicht offen, ohne Anlagezeit bleibt offen', () => {
  const ab = plan.abMs('2026-12-15T00:00');
  const leer = new Set();
  assert.equal(plan.istOffen(bestellung(B1, { created_at: '2026-12-14T22:59:59Z' }), leer, { abMs: ab }), false);
  assert.equal(plan.istOffen(bestellung(B1, { created_at: '2026-12-14T23:00:00Z' }), leer, { abMs: ab }), true);
  assert.equal(plan.istOffen(bestellung(B1, { created_at: null }), leer, { abMs: ab }), true);
  assert.equal(plan.istOffen(bestellung(B1, { created_at: '2026-01-01T00:00:00Z' }), leer), true);
  assert.equal(plan.istOffen(bestellung(B1, { created_at: '2026-12-14T08:00:00Z', done: true, ser_status: 'ok' }), leer, { abMs: ab }), false);
});

test('Stichtag (#682): Einstellung lesen, setzen, prüfen; wirkt auf Auswahl und Übernahme', async () => {
  bestellungen = [bestellung(B1, { created_at: '2026-12-14T08:00:00Z' }), bestellung(B2, { created_at: '2026-12-15T06:00:00Z', customer_name: 'Zweiter' })];
  assert.deepEqual((await rufe('GET', '/einstellungen')).daten, { bestellungenAb: null });
  assert.equal((await rufe('GET', '/offene-bestellungen')).daten.length, 2);
  assert.equal((await rufe('PUT', '/einstellungen', { bestellungenAb: '15.12.2026' })).status, 400);
  assert.deepEqual((await rufe('PUT', '/einstellungen', { bestellungenAb: '2026-12-15T00:00' })).daten, { bestellungenAb: '2026-12-15T00:00' });
  assert.deepEqual((await rufe('GET', '/offene-bestellungen')).daten.map((b) => b.id), [B2]);
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] })).status, 409);
  assert.equal((await rufe('PUT', '/einstellungen', { bestellungenAb: '' })).daten.bestellungenAb, null);
  assert.equal((await rufe('GET', '/offene-bestellungen')).daten.length, 2);
});

test('Von SER akzeptiert und im Shop auf done (#732): in der Dispo offen, wählbar und einplanbar', async () => {
  bestellungen = [bestellung(B1, { done: true, ser_status: 'ok' }), bestellung(B2, { done: true, ser_status: 'err' })];
  assert.deepEqual((await rufe('GET', '/offene-bestellungen')).daten.map((b) => b.id), [B1, B2]);
  const s = (await rufe('GET', '/dispo-status')).daten;
  assert.deepEqual([s[B1], s[B2]], [{ status: 'offen' }, { status: 'offen' }]);
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] })).status, 201);
  assert.equal((await rufe('GET', '/dispo-status')).daten[B1].status, 'tour');
  await rufe('POST', '/bestell-vermerk', { bestellIds: [B2], vermerk: 'ausgeliefert' });
  assert.deepEqual((await rufe('GET', '/offene-bestellungen')).daten, []);
});

test('Vermerk von Hand: ausgeliefert nimmt aus der Dispo, offen holt trotz Stichtag hinein', async () => {
  bestellungen = [bestellung(B1, { created_at: '2026-12-14T08:00:00Z', done: true }), bestellung(B2, { created_at: '2026-12-16T08:00:00Z' })];
  await rufe('PUT', '/einstellungen', { bestellungenAb: '2026-12-15T00:00' });
  const offene = async () => (await rufe('GET', '/offene-bestellungen')).daten.map((b) => b.id);
  assert.deepEqual(await offene(), [B2]);
  let s = (await rufe('GET', '/dispo-status')).daten;
  assert.deepEqual([s[B1], s[B2]], [{ status: 'nicht_offen', grund: 'vor dem Stichtag' }, { status: 'offen' }]);

  s = (await rufe('POST', '/bestell-vermerk', { bestellIds: [B2], vermerk: 'ausgeliefert' })).daten;
  assert.equal(s[B2].status, 'ausgeliefert');
  assert.deepEqual(await offene(), []);
  assert.equal((await rufe('POST', '/bestell-vermerk', { bestellIds: [B1], vermerk: 'offen' })).daten[B1].status, 'offen');
  assert.deepEqual(await offene(), [B1]);
  // Rückgängig: ohne Vermerk ist B2 ohnehin offen, also bleibt keiner stehen
  await rufe('POST', '/bestell-vermerk', { bestellIds: [B2], vermerk: 'offen' });
  assert.equal(vermerke.has(B2), false);
  assert.deepEqual(await offene(), [B1, B2]);

  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] })).status, 201, 'hereingeholte Bestellung geht in die Tour');
  assert.equal((await rufe('GET', '/dispo-status')).daten[B1].tour.id, t.id);
  const belegt = await rufe('POST', '/bestell-vermerk', { bestellIds: [B2, B1], vermerk: 'ausgeliefert' });
  assert.equal(belegt.status, 409);
  assert.equal(vermerke.has(B2), false, 'alles oder nichts');
  assert.equal((await rufe('POST', '/bestell-vermerk', { bestellIds: ['gibtsnicht'], vermerk: 'offen' })).status, 404);
  assert.equal((await rufe('POST', '/bestell-vermerk', { bestellIds: [B2], vermerk: 'quatsch' })).status, 400);
  bestellungen[1].status = 'cancelled';
  assert.equal((await rufe('POST', '/bestell-vermerk', { bestellIds: [B2], vermerk: 'offen' })).status, 409);
});

// ── Anderes Gerät (#544) ──
test('Anderes Gerät (#544): laufende Tour umsetzen, Auswahl ohne Handys anderer Fahrer, Eintrag im Protokoll', async () => {
  const t = await neueTour();
  assert.equal((await rufe('POST', `/${t.id}/geraet`, { geraetId: 2 })).daten.code, 'status_unpassend', 'vor dem Start gehört die Tour keinem Gerät');
  Object.assign(touren[0], { status: 'unterwegs', geraet_id: 1, geraet_kennung: 'T1' });
  assert.deepEqual((await rufe('GET', `/${t.id}`)).daten.geraet, { id: 1, kennung: 'T1', letzterKontakt: null });
  assert.deepEqual((await rufe('GET', `/${t.id}/geraete`)).daten.map((g) => [g.kennung, g.hier]), [['HSEPP', false], ['T1', true], ['T2', false]]);

  const datum = touren[0].datum;
  touren[0].datum = '2020-01-02';
  assert.equal((await rufe('POST', `/${t.id}/geraet`, { geraetId: 2 })).daten.code, 'nicht_heute', 'Geräte laden nur Touren von heute');
  touren[0].datum = datum;

  assert.equal((await rufe('POST', `/${t.id}/geraet`, { geraetId: 3 })).daten.code, 'geraet_ungeeignet');
  assert.equal((await rufe('POST', `/${t.id}/geraet`, {})).daten.code, 'geraet_ungeeignet');
  assert.equal((await rufe('POST', `/${t.id}/geraet`, { geraetId: 1 })).daten.code, 'schon_hier');

  const r = await rufe('POST', `/${t.id}/geraet`, { geraetId: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.daten.geraet.kennung, 'HSEPP');
  assert.equal(r.daten.uebergabe.von, 'T1');
  const p = (await rufe('GET', `/${t.id}/protokoll`)).daten;
  assert.deepEqual(p.map((z) => [z.aktion, z.grund]), [['uebergabe', 'T1 → HSEPP (Büro)']]);
});

test('Anderes Gerät (#544): Stopp ohne Beleg nach „schon erledigt“ ist gekennzeichnet', async () => {
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1, B2] });
  Object.assign(stopps[0], { status: 'beliefert', belege: 0 });
  Object.assign(stopps[1], { status: 'beliefert', belege: 1 });
  assert.deepEqual((await rufe('GET', `/${t.id}`)).daten.stoppListe.map((s) => s.belegFehlt), [true, false]);
});

// ── Tour nur mit Fahrzeug (#727) ──
test('Freigabe (#727): ohne Fahrzeug oder ohne Ladebasis abgelehnt, die Meldung nennt, was fehlt', async () => {
  const faelle = [
    [{}, 'fahrzeug_fehlt', /Fahrzeug und Ladebasis fehlen/],
    [{ ladebasisId: 3 }, 'fahrzeug_fehlt', /: Fahrzeug fehlt/],
    [{ fahrzeug: 'RO-DR 101' }, 'ladebasis_fehlt', /: Ladebasis fehlt/],
  ];
  for (const [kopf, code, meldung] of faelle) {
    bestellungen = [bestellung(B1)]; stopps = [];
    const t = await neueTour(kopf);
    await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
    const r = await rufe('POST', `/${t.id}/freigeben`);
    assert.deepEqual([r.status, r.daten.code], [422, code]);
    assert.match(r.daten.error, meldung);
    assert.equal((await rufe('GET', `/${t.id}`)).daten.status, 'entwurf');
    await rufe('PATCH', `/${t.id}`, { fahrzeug: 'RO-DR 101', ladebasisId: 3 });
    assert.equal((await rufe('POST', `/${t.id}/freigeben`)).daten.status, 'freigegeben');
  }
  assert.throws(() => plan.pruefeFreigabe({ fahrzeug: '  ', ladebasis_id: 3 }), (e) => e.code === 'fahrzeug_fehlt');
});

test('Fahrzeug-Auswahl (#727): aktive Fahrzeuge; gespeichert wird der Text des Lagerorts, alte Freitexte bleiben stehen', async () => {
  assert.deepEqual((await rufe('GET', '/fahrzeuge')).daten, [{ id: 20, name: 'Fahrzeug 1', fahrzeug: 'RO-DR 101' }, { id: 22, name: 'Anhänger', fahrzeug: null }]);
  assert.equal((await neueTour({ fahrzeug: 'ro dr101' })).fahrzeug, 'RO-DR 101');
  for (const fahrzeug of ['Sprinter', 'RO-DR 99', 'Hemhof']) {
    const r = await rufe('POST', '', { datum: '2026-11-18', bezeichnung: 'x', employeeId: 7, fahrzeug });
    assert.deepEqual([r.status, r.daten.code], [400, 'fahrzeug_unbekannt'], fahrzeug);
  }
  const t = await neueTour();
  touren.find((x) => x.id === t.id).fahrzeug = 'Sprinter';
  assert.equal((await rufe('PATCH', `/${t.id}`, { fahrzeug: 'Sprinter', ladebasisId: 4 })).daten.fahrzeug, 'Sprinter', 'unverändert');
  assert.equal((await rufe('PATCH', `/${t.id}`, { bezeichnung: 'neu' })).daten.fahrzeug, 'Sprinter');
  assert.equal((await rufe('PATCH', `/${t.id}`, { fahrzeug: 'LKW' })).daten.code, 'fahrzeug_unbekannt');

  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1] });
  const v = (await rufe('POST', `/${t.id}/als-vorlage`, { name: 'Alt' })).daten;
  assert.equal(v.fahrzeug, 'Sprinter', 'Vorlage aus einer Tour mit altem Text');
  const kopf = { name: 'Alt', employeeId: 7, kunden: [] };
  assert.equal((await rufe('PUT', `/vorlagen/${v.id}`, { ...kopf, fahrzeug: 'Sprinter' })).daten.fahrzeug, 'Sprinter');
  assert.equal((await rufe('PUT', `/vorlagen/${v.id}`, { ...kopf, fahrzeug: 'LKW' })).daten.code, 'fahrzeug_unbekannt');
  assert.equal((await rufe('PUT', `/vorlagen/${v.id}`, { ...kopf, fahrzeug: 'RO-DR 101' })).daten.fahrzeug, 'RO-DR 101');
});

test('Fahrzeug nachtragen (#727): nur unterwegs oder beendet und nur, wenn keins eingetragen ist; steht im Protokoll', async () => {
  const t = await neueTour({ ladebasisId: 3 });
  const zeile = touren.find((x) => x.id === t.id);
  for (const status of ['entwurf', 'freigegeben', 'storniert']) {
    zeile.status = status;
    assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101' })).daten.code, 'status_unpassend', status);
  }
  for (const status of ['unterwegs', 'beendet']) {
    Object.assign(zeile, { status, fahrzeug: null, gestartet_am: '2026-11-18T06:00:00Z' });
    protokollZeilen = [];
    assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, {})).status, 400);
    assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'Sprinter' })).daten.code, 'fahrzeug_unbekannt');
    const r = await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101' });
    assert.deepEqual([r.status, r.daten.fahrzeug, r.daten.status], [200, 'RO-DR 101', status]);
    assert.deepEqual((await rufe('GET', `/${t.id}/protokoll`)).daten.map((z) => [z.aktion, z.grund]), [['fahrzeug_nachgetragen', 'RO-DR 101']]);
    assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101' })).daten.code, 'fahrzeug_vorhanden');
  }
  zeile.fahrzeug = null; nachtragVerloren = true;
  assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101' })).status, 409, 'inzwischen geändert');
});

test('Fahrzeug nachtragen (#727): Ladebasis nach dem Tourstart gezählt: erst Warnung, eingetragen wird nur mit Bestätigung', async () => {
  const t = await neueTour({ ladebasisId: 3 });
  const zeile = touren.find((x) => x.id === t.id);
  Object.assign(zeile, { status: 'beendet', gestartet_am: '2026-11-18T06:00:00Z' });
  lagerorte[0].gezaehlt_am = '2026-11-18T09:00:00Z';
  for (const bestaetigt of [undefined, false, 'ja']) {
    const w = await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101', bestaetigt });
    assert.deepEqual([w.status, w.daten.code], [409, 'nachtrag_warnung']);
    assert.match(w.daten.error, /Hemhof wurde am 18\.11\.2026, 10:00 gezählt.*doppelt abgezogen/);
  }
  assert.equal(zeile.fahrzeug, null);
  assert.equal(protokollZeilen.length, 0);
  assert.equal((await rufe('POST', `/${t.id}/fahrzeug`, { fahrzeug: 'RO-DR 101', bestaetigt: true })).daten.fahrzeug, 'RO-DR 101');
  assert.match(protokollZeilen[0].grund, /^RO-DR 101, trotz Warnung: Hemhof/);
});

test('#735: Stopp zeigt Barzahler laut Kundenstamm, unbekannte Kunden null', async () => {
  bestellungen = [bestellung(B1), bestellung(B2, { lexware_customer_number: '20002' })];
  const t = await neueTour();
  await rufe('POST', `/${t.id}/bestellungen`, { bestellIds: [B1, B2] });
  const d = (await rufe('GET', `/${t.id}`)).daten;
  assert.deepEqual(d.stoppListe.map((s) => [s.kundeNr, s.barzahler]), [['10001', true], ['20002', null]]);
});
