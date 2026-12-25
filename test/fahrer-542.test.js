/**
 * #542 Fahrer-App: GET /heute und POST /ereignisse – ohne Datenbank (Speicher im RAM, gleiche Schnittstelle
 * wie services/fahrerTouren.js). Die Anmeldung (#541) ersetzt hier eine Middleware, die req.fahrer aus einem Header setzt.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const { FahrerFehler } = require('../src/services/fahrerKrypto');
const { erstelleTourRouter, tagInBerlin } = require('../src/routes/api/fahrer/touren');

// ── Speicher im RAM ──────────────────────────────────────────────────────────
function ramSpeicher() {
  const s = {
    touren: [], stopps: [], positionen: [], ereignisse: [], belege: [], belegPositionen: [],
    geraete: [{ id: 1, kennung: 'T1', ls_stand: 3, bv_stand: 0 }, { id: 2, kennung: 'HSEPP', ls_stand: 0, bv_stand: 0 },
      { id: 3, kennung: 'L1', ls_stand: 0, bv_stand: 0 }, { id: 4, kennung: 'L2', ls_stand: 0, bv_stand: 0 }],
    einstellungen: {}, protokoll: [], uebergaben: [],
    artikelListe: [
      { artikel_nr: '7801200', bezeichnung: 'Propan 11 kg', typ: 'F', aktiv: 1, gasart: 'Propan', kategorie: 'propan', kg_fuellung: '11.00',
        un_nr: '1965', gefahrklasse: '2.1', ggvs_faktor: 3, befoerderungskategorie: 2, preis_netto_cent: 2926, mwst_satz: '19.0', pfand_artikel_nr: '2801200' },
      { artikel_nr: 'T002', bezeichnung: 'Sauerstoff 10 l', gasart: 'Sauerstoff', kategorie: 'technisch', kg_fuellung: null },
    ],
  };
  const geraet = (id) => s.geraete.find((g) => g.id === id);
  const mitKennung = (t) => t && {
    ...t, geraet_kennung: geraet(t.geraet_id)?.kennung || null, geraet_gesehen: geraet(t.geraet_id)?.gesehen || null,
    uebergeben_von_kennung: geraet(t.uebergeben_von)?.kennung || null, uebergeben_von_gesehen: geraet(t.uebergeben_von)?.gesehen || null,
  };
  return Object.assign(s, {
    async ladbareTouren(employeeId, datum) {
      return s.touren.filter((t) => t.employee_id === employeeId && t.datum === datum && ['freigegeben', 'unterwegs'].includes(t.status)).map(mitKennung);
    },
    async stoppsZuTouren(ids) {
      const gemeldet = (id) => s.ereignisse.filter((e) => e.stoppId === id && e.status === 'ok' && ['stopp.schon_erledigt', 'stopp.nicht_angetroffen'].includes(e.typ)).at(-1)?.typ;
      return s.stopps.filter((x) => ids.includes(x.tour_id))
        .map((x) => ({ ...x, schon_erledigt: gemeldet(x.id) === 'stopp.schon_erledigt' && !s.belege.some((b) => b.stoppId === x.id) ? 1 : 0 }));
    },
    async gebuchtZuTouren(ids) {
      return {
        belege: s.belege.filter((b) => ids.includes(b.tourId) && !b.storniertAm).map((b) => ({
          ls_nummer: b.lsNummer, tour_id: b.tourId, stopp_id: b.stoppId, kennung: geraet(b.geraetId)?.kennung || null,
          positionen: s.belegPositionen.filter((p) => p.lsNummer === b.lsNummer).map((p) => ({ artikel_nr: p.artikelNr, bezeichnung: p.bezeichnung, geliefert: String(p.geliefert), leergut: String(p.leergut) })),
        })),
        zuladungen: s.ereignisse.filter((e) => ids.includes(e.tourId) && e.typ === 'tour.zugeladen' && e.status === 'ok').map((e) => ({ uuid: e.uuid, tour_id: e.tourId, payload: e.payload })),
        tausche: s.ereignisse.filter((e) => ids.includes(e.tourId) && e.typ === 'stopp.tausch' && e.status === 'ok').map((e) => ({ uuid: e.uuid, tour_id: e.tourId, stopp_id: e.stoppId, geraet_zeit: e.geraetZeit, geraet_kennung: geraet(e.geraetId).kennung, payload: e.payload })),
      };
    },
    async setzeGeraet({ tourId, vonGeraetId, nachGeraetId, jetzt, von, grund }) {
      const t = s.touren.find((x) => x.id === tourId);
      if (t.status !== 'unterwegs' || t.geraet_id !== vonGeraetId) return false;
      Object.assign(t, { geraet_id: nachGeraetId, uebergeben_von: vonGeraetId, uebergeben_am: jetzt, version: t.version + 1 });
      s.protokoll.push({ tourId, von, grund });
      s.uebergaben.push({ tour_id: tourId, geraet_id: vonGeraetId });
      return true;
    },
    async uebergabenZuTouren(ids) {
      const je = new Map(s.uebergaben.filter((u) => ids.includes(u.tour_id)).map((u) => [`${u.tour_id}|${u.geraet_id}`, u]));
      return [...je.values()].map((u) => ({ ...u, kennung: geraet(u.geraet_id).kennung, zuletzt_gesehen: geraet(u.geraet_id).gesehen || null }));
    },
    async positionenZuStopps(ids) { return s.positionen.filter((p) => ids.includes(p.stopp_id)); },
    async artikel(auch = []) { return s.artikelListe.filter((a) => a.aktiv !== 0 || auch.includes(a.artikel_nr)); },
    async tourNachId(id) { return mitKennung(s.touren.find((t) => t.id === id)) || null; },
    async stoppNachId(id) { return s.stopps.find((x) => x.id === id) || null; },
    async ereignisStatus(uuid) { return s.ereignisse.find((e) => e.uuid === uuid)?.status || null; },
    async lsStand(geraetId) { return s.geraete.find((g) => g.id === geraetId).ls_stand; },
    async staende(geraetId) { const g = s.geraete.find((x) => x.id === geraetId); return { lsStand: g.ls_stand, bvStand: g.bv_stand }; },
    async tbStand(geraetId) {
      if (s.tbFehler) throw new Error('kaputt');
      return Math.max(0, ...s.ereignisse.filter((e) => e.geraetId === geraetId && e.typ === 'stopp.tausch').map((e) => Number(/^TB-.+-(\d+)$/.exec(JSON.parse(e.payload).tb_nummer || '')?.[1] || 0)));
    },
    async belegNachNummer(nr) {
      const b = s.belege.find((x) => x.lsNummer === nr);
      return b ? { ls_nummer: b.lsNummer, belegart: b.belegart, geraet_id: b.geraetId, erstellt_am: b.erstelltAm, storniert_am: b.storniertAm || null } : null;
    },
    async einstellung(k) { return s.einstellungen[k] ?? null; },
    async bucheEreignis({ ereignis, aenderungen = [] }) {
      const alt = s.ereignisse.find((e) => e.uuid === ereignis.uuid);
      if (alt?.status === 'ok') return 'doppelt';
      const beleg = aenderungen.find((a) => a.art === 'beleg');
      if (beleg && s.belege.some((b) => b.lsNummer === beleg.beleg.lsNummer)) {
        throw new FahrerFehler(409, 'ls_doppelt', 'LS-Nummer ist schon zu einem anderen Ereignis gebucht');
      }
      const id = alt ? alt.id : s.ereignisse.length + 1;
      if (alt) Object.assign(alt, ereignis); else s.ereignisse.push({ id, ...ereignis });
      for (const a of aenderungen) {
        if (a.art === 'tourStart') {
          const t = s.touren.find((x) => x.id === a.tourId);
          if (t.status === 'freigegeben') Object.assign(t, { status: 'unterwegs', geraet_id: a.geraetId, gestartet_am: a.zeit });
        } else if (a.art === 'tourEnde') {
          const t = s.touren.find((x) => x.id === a.tourId);
          if (t.status === 'unterwegs' && t.geraet_id === a.geraetId) Object.assign(t, { status: 'beendet', beendet_durch: 'fahrer' });
        } else if (a.art === 'stoppStatus') {
          const x = s.stopps.find((y) => y.id === a.stoppId);
          const ohneBeleg = a.auchOhneBeleg && x.status === 'beliefert' && !s.belege.some((b) => b.stoppId === x.id)
            && !s.ereignisse.some((e) => e.stoppId === x.id && e.typ === 'stopp.tausch' && e.status === 'ok');
          if (a.nurAus.includes(x.status) || ohneBeleg) x.status = a.status;
        } else if (a.art === 'beleg') {
          s.belege.push({ ...a.beleg, ereignisId: id });
          s.belegPositionen.push(...a.positionen.map((p) => ({ ...p, lsNummer: a.beleg.lsNummer })));
        } else if (a.art === 'lsStand') {
          const g = s.geraete.find((y) => y.id === a.geraetId);
          g.ls_stand = Math.max(g.ls_stand, a.stand);
        } else if (a.art === 'bvStand') {
          const g = s.geraete.find((y) => y.id === a.geraetId);
          g.bv_stand = Math.max(g.bv_stand, a.stand);
        } else if (a.art === 'storno') {
          const b = s.belege.find((y) => y.lsNummer === a.lsNummer && y.belegart === 'BV' && !y.storniertAm);
          if (b) Object.assign(b, { storniertAm: a.storniertAm, stornoGrund: a.grund, stornoVerkaeufer: a.verkaeufer, stornoEreignisId: id });
        }
      }
      return 'neu';
    },
  });
}

// ── Testdaten ────────────────────────────────────────────────────────────────
const SEPP = { geraetId: 1, geraetUid: 'u1', kennung: 'T1', rolle: 'tablet', mitarbeiterId: 7, tagestokenId: 1 };
const SEPP_HANDY = { ...SEPP, geraetId: 2, kennung: 'HSEPP', rolle: 'notfall' };
const ANNA = { ...SEPP, mitarbeiterId: 8 };
// Lager-Geräte (#516): kein Mitarbeiter, Rolle lager
const LAGER = { geraetId: 3, geraetUid: 'u3', kennung: 'L1', rolle: 'lager', mitarbeiterId: null, tagestokenId: 3 };
const LAGER2 = { ...LAGER, geraetId: 4, geraetUid: 'u4', kennung: 'L2', tagestokenId: 4 };
const KUNDENSTAMM = [{ id: '10511', name: 'Landgasthof Seeblick', adresse: 'Seestr. 2, 83370 Seeon', barzahler: true }, { id: '10234', name: 'Metallbau Obermaier', adresse: null }];

function befuelle(s) {
  s.touren.push(
    { id: 1, datum: '2026-11-13', bezeichnung: 'Freitag Obing', employee_id: 7, fahrer_name: 'Sepp Huber', fahrzeug: 'RO-DR 101', status: 'freigegeben', version: 2, geraet_id: null, beendet_durch: null, ladebasis_name: 'Seeon', ladebasis_adresse: 'Grünweg 1, 83370 Seeon' },
    { id: 2, datum: '2026-11-13', bezeichnung: 'Entwurf', employee_id: 7, status: 'entwurf', version: 1, geraet_id: null },
    { id: 3, datum: '2026-11-12', bezeichnung: 'Gestern', employee_id: 7, status: 'freigegeben', version: 1, geraet_id: null },
    { id: 4, datum: '2026-11-13', bezeichnung: 'Annas Tour', employee_id: 8, status: 'freigegeben', version: 1, geraet_id: null },
    { id: 5, datum: '2026-11-13', bezeichnung: 'Läuft auf Handy', employee_id: 7, status: 'unterwegs', version: 1, geraet_id: 2 },
  );
  s.stopps.push(
    { id: 11, tour_id: 1, reihenfolge: 1, auftrag_ref: 'B-1', kunde_nr: '10001', kunde_name: 'Schlosserei Huber', kunde_adresse: 'Gewerbestr. 4, Obing', hinweise: null, lieferzeit: 'vormittags', status: 'offen' },
    { id: 12, tour_id: 1, reihenfolge: 2, auftrag_ref: 'B-2', kunde_nr: '10002', kunde_name: 'Gasthof zur Post', kunde_adresse: 'Dorfplatz 1', hinweise: 'Hintereingang', lieferzeit: 'bis 11 Uhr', status: 'offen' },
    { id: 13, tour_id: 1, reihenfolge: 3, auftrag_ref: 'B-3', kunde_nr: '10001', kunde_name: 'Schlosserei Huber', kunde_adresse: 'Gewerbestr. 4, Obing', hinweise: null, lieferzeit: null, status: 'offen' },
    { id: 51, tour_id: 5, reihenfolge: 1, kunde_nr: '10003', kunde_name: 'Hof Gruber', status: 'offen' },
  );
  s.positionen.push(
    { id: 101, stopp_id: 11, artikel_nr: '7801200', soll_menge: '2.00' },
    { id: 102, stopp_id: 12, artikel_nr: 'T002', soll_menge: '1.00' },
    { id: 103, stopp_id: 13, artikel_nr: '7801300', soll_menge: '0.00', soll_leergut: '2.00' },
  );
}

// ── Server ───────────────────────────────────────────────────────────────────
let uhrMs;
let store;
let server;
let basis;
// Kundenstamm mit Stand für Fahrer-Tablet und Notfall-Handy (#612); je Test austauschbar.
const STAMM_STAND = '2026-11-13T04:00:00.000Z';
let stammMitStand;
// Neueste Fahrer-App (#666); je Test austauschbar.
let neuesteApp;
const angemeldet = new Map([['sepp', SEPP], ['sepp-handy', SEPP_HANDY], ['anna', ANNA], ['lager', LAGER], ['lager2', LAGER2]]);

// Frische Daten je Test; der Router sieht über den Proxy immer den aktuellen Speicher.
beforeEach(() => {
  uhrMs = Date.UTC(2026, 10, 13, 5, 0, 0); // 13.11.2026, 06:00 in Bayern
  store = ramSpeicher();
  befuelle(store);
  stammMitStand = async () => ({ stand: STAMM_STAND, kunden: KUNDENSTAMM });
  neuesteApp = async () => null;
});

before(async () => {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  const requireFahrer = (req, res, next) => {
    const f = angemeldet.get(req.headers['x-test-fahrer']);
    if (!f) return res.status(401).json({ code: 'token_ungueltig' });
    req.fahrer = f;
    next();
  };
  const proxyStore = new Proxy({}, { get: (_, k) => (...a) => store[k](...a) });
  app.use('/api/fahrer', erstelleTourRouter({
    store: proxyStore, requireFahrer, holeKundenstamm: async () => KUNDENSTAMM,
    holeKundenstammMitStand: () => stammMitStand(), kundenstammFristMs: 50, uhr: () => uhrMs,
    holeNeuesteApp: () => neuesteApp(),
  }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  basis = `http://127.0.0.1:${server.address().port}/api/fahrer`;
});
after(() => server.close());

async function rufe(pfad, { fahrer = 'sepp', body } = {}) {
  const r = await fetch(basis + pfad, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-test-fahrer': fahrer },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, daten: r.status === 204 ? null : await r.json() };
}

let lfd = 0;
const ev = (typ, nutzdaten = {}, { geraet = 'T1', id = crypto.randomUUID(), zeit = new Date(uhrMs).toISOString() } = {}) =>
  ({ id, lfd: ++lfd, typ, geraet, zeit, ...nutzdaten });

const beleg = (ls, nutzdaten = {}) => ev('beleg.erstellt', {
  ls_nummer: ls, tour_id: '1', stopp_id: '11', erstellt_am: new Date(uhrMs).toISOString(), unterzeichner: 'Huber',
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: 2, geliefert: 2, leergut: 2 }],
  unterschrift_png: 'iVBORw0KGgo=', ...nutzdaten,
});

const senden = (ereignisse, fahrer) => rufe('/ereignisse', { fahrer, body: { ereignisse } });

// ── GET /heute ───────────────────────────────────────────────────────────────
test('heute: nur freigegebene/laufende Touren des Fahrers von heute, mit Stopps, Kunden und Artikeln', async () => {
  const { status, daten } = await rufe('/heute');
  assert.equal(status, 200);
  assert.equal(daten.datum, '2026-11-13');
  assert.deepEqual(daten.geraet, { kennung: 'T1', lsStand: 3, bvStand: 0, tbStand: 0 });
  assert.deepEqual(daten.touren.map((t) => t.id), ['1']);
  const t = daten.touren[0];
  assert.equal(t.version, '2');
  assert.equal(t.fahrzeug, 'RO-DR 101');
  assert.deepEqual(t.stopps.map((s) => s.id), ['11', '12', '13']);
  assert.deepEqual(t.stopps[0].positionen, [{ id: '101', artikelId: '7801200', sollMenge: 2, sollLeergut: null }]);
  // #614: reine Leergut-Position kommt mit sollMenge 0 und der bestellten Leermenge
  assert.deepEqual(t.stopps.find((x) => x.id === '13').positionen, [{ id: '103', artikelId: '7801300', sollMenge: 0, sollLeergut: 2 }]);
  assert.equal(t.stopps[1].kundeId, '10002');
  assert.deepEqual(daten.kunden.map((k) => k.id), ['10001', '10002'], 'Kunde nur einmal, auch bei zwei Stopps');
  assert.equal(daten.kunden[1].hinweise, 'Hintereingang');
  assert.deepEqual(daten.artikel[0], {
    id: '7801200', bezeichnung: 'Propan 11 kg', typ: 'F', aktiv: true, gasart: 'Propan', kategorie: 'propan', faktor: 11,
    druckText: 'UN 1965 · Klasse 2.1', unNr: '1965', gefahrklasse: '2.1', ggvsFaktor: 3, befoerderungskategorie: 2,
    adrBezeichnung: null, fuellgewichtKg: null, fuellmenge: null, fuellmengeEinheit: null, inhaltL: null, preisNettoCent: 2926, mwstSatz: 19, pfandArtikelId: '2801200', kaufflascheArtikelId: null,
    leergewichtKg: null,
  });
  assert.equal(daten.artikel[1].faktor, null);
  assert.equal(daten.artikel[1].druckText, ''); // kein Gefahrgut-Eintrag → kein Druckzeilen-Text
  assert.equal(daten.artikel[1].preisNettoCent, null);
  assert.deepEqual(daten.andereGeraete, [{ tourId: '5', name: 'Läuft auf Handy', kennung: 'HSEPP', letzterKontakt: null, stopps: 1, erledigt: 0 }]);
});

test('heute (#514): Ladebasis je Tour, null ohne Zuordnung, Adresse null solange sie fehlt', async () => {
  const mit = (await rufe('/heute')).daten.touren[0];
  assert.deepEqual(mit.ladebasis, { name: 'Seeon', adresse: 'Grünweg 1, 83370 Seeon' });

  const ohne = (await rufe('/heute', { fahrer: 'sepp-handy' })).daten.touren.find((t) => t.id === '5');
  assert.equal(ohne.ladebasis, null);

  Object.assign(store.touren[0], { ladebasis_name: 'Rimsting Tyczka', ladebasis_adresse: null });
  assert.deepEqual((await rufe('/heute')).daten.touren[0].ladebasis, { name: 'Rimsting Tyczka', adresse: null });
});

test('heute: Tour auf dem Notfall-Handy lädt nur das Handy', async () => {
  const { daten } = await rufe('/heute', { fahrer: 'sepp-handy' });
  assert.deepEqual(daten.touren.map((t) => t.id), ['1', '5']);
  assert.deepEqual(daten.andereGeraete, []);
});

test('heute: Tag wird in Bayern gerechnet (23:30 UTC = schon morgen)', async () => {
  assert.equal(tagInBerlin(Date.UTC(2026, 10, 12, 23, 30)), '2026-11-13');
  assert.equal(tagInBerlin(Date.UTC(2026, 6, 12, 22, 30)), '2026-07-13', 'Sommerzeit');
  uhrMs = Date.UTC(2026, 10, 12, 22, 30);
  const { daten } = await rufe('/heute');
  assert.equal(daten.datum, '2026-11-12');
  assert.deepEqual(daten.touren.map((t) => t.id), ['3']);
});

test('heute: ohne Anmeldung 401', async () => {
  const { status } = await rufe('/heute', { fahrer: 'niemand' });
  assert.equal(status, 401);
});

// ── POST /ereignisse ─────────────────────────────────────────────────────────
test('ereignisse: ganzer Tag – Start, nicht angetroffen, Beleg, Ende', async () => {
  const stapel = [
    ev('tour.gestartet', { tour_id: '1' }),
    ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '12' }),
    beleg('LS-T1-0004'),
    ev('tour.beendet', { tour_id: '1' }),
  ];
  const { status, daten } = await senden(stapel);
  assert.equal(status, 200);
  assert.deepEqual(daten.ergebnisse, stapel.map((e) => ({ id: e.id, status: 'ok' })));
  assert.equal(daten.lsStand, 4);

  const t = store.touren.find((x) => x.id === 1);
  assert.equal(t.status, 'beendet');
  assert.equal(t.geraet_id, 1);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
  assert.equal(store.stopps.find((s) => s.id === 12).status, 'nicht_angetroffen');
  assert.equal(store.belege.length, 1);
  assert.equal(store.belege[0].kundeNr, '10001');
  assert.equal(store.belege[0].unterschriftPng, 'iVBORw0KGgo=');
  assert.deepEqual(store.belegPositionen[0], { artikelNr: '7801200', bezeichnung: 'Propan 11 kg', soll: 2, geliefert: 2, leergut: 2, preisNettoCent: null, mwstSatz: null, lsNummer: 'LS-T1-0004' });
  assert.equal(store.ereignisse.length, 4);
  assert.equal(JSON.parse(store.ereignisse[2].payload).ls_nummer, 'LS-T1-0004', 'Ereignis bleibt im Original erhalten');
});

test('ereignisse: Wiederholung desselben Stapels bucht nichts doppelt', async () => {
  const stapel = [ev('tour.gestartet', { tour_id: '1' }), beleg('LS-T1-0004')];
  await senden(stapel);
  const { daten } = await senden(stapel);
  assert.deepEqual(daten.ergebnisse.map((r) => r.status), ['doppelt', 'doppelt']);
  assert.equal(store.belege.length, 1);
  assert.equal(store.ereignisse.length, 2);
});

test('ereignisse: werden nach laufender Nummer verarbeitet, Antwort in Sende-Reihenfolge', async () => {
  const start = ev('tour.gestartet', { tour_id: '1' });
  const ende = ev('tour.beendet', { tour_id: '1' });
  const { daten } = await senden([ende, start]);
  assert.deepEqual(daten.ergebnisse, [{ id: ende.id, status: 'ok' }, { id: start.id, status: 'ok' }]);
  assert.equal(store.touren.find((x) => x.id === 1).status, 'beendet');
});

test('ereignisse: Beleg nach „Tour im Büro beenden“ wird angenommen und markiert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  Object.assign(store.touren.find((x) => x.id === 1), { status: 'beendet', beendet_durch: 'buero' });
  const b = beleg('LS-T1-0005');
  const e = ev('tour.beendet', { tour_id: '1' });
  const { daten } = await senden([b, e]);
  assert.deepEqual(daten.ergebnisse, [
    { id: b.id, status: 'ok', markierung: 'nach_buero_ende' },
    { id: e.id, status: 'ok', markierung: 'nach_buero_ende' },
  ]);
  assert.equal(store.belege[0].markierung, 'nach_buero_ende');
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('ereignisse: altes Tablet nach Übergabe – Beleg markiert, neue Tour-Ereignisse abgelehnt', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  store.touren.find((x) => x.id === 1).geraet_id = 2; // #544: Tour aufs Handy umgesetzt
  const b = beleg('LS-T1-0006');
  const n = ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '12' });
  const e = ev('tour.beendet', { tour_id: '1' });
  const { daten } = await senden([b, n, e]);
  assert.deepEqual(daten.ergebnisse[0], { id: b.id, status: 'ok', markierung: 'nach_uebergabe' });
  assert.equal(daten.ergebnisse[1].code, 'tour_auf_anderem_geraet');
  assert.equal(daten.ergebnisse[2].code, 'tour_auf_anderem_geraet');
  assert.equal(store.stopps.find((s) => s.id === 12).status, 'offen');
  assert.equal(store.touren.find((x) => x.id === 1).status, 'unterwegs');
});

test('ereignisse: Beleg bei stornierter Tour bleibt gültig, Stopp wird beliefert', async () => {
  Object.assign(store.touren.find((x) => x.id === 1), { status: 'storniert' });
  store.stopps.find((s) => s.id === 11).status = 'storniert';
  const b = beleg('LS-T1-0007');
  const { daten } = await senden([b]);
  assert.deepEqual(daten.ergebnisse, [{ id: b.id, status: 'ok', markierung: 'tour_storniert' }]);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('ereignisse: Beleg ohne Tour oder mit unbekannter Tour wird angenommen', async () => {
  const ohne = beleg('LS-T1-0008', { tour_id: null, stopp_id: null });
  const unbekannt = beleg('LS-T1-0009', { tour_id: '999' });
  const { daten } = await senden([ohne, unbekannt]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.markierung), ['ohne_tour', 'tour_unbekannt']);
  assert.equal(store.belege.length, 2);
  assert.equal(daten.lsStand, 9);
});

// ── Neuer Beleg ohne Bestellung (#615, #646) ─────────────────────────────────
const ohneBestellung = (ls, nutzdaten = {}) => beleg(ls, {
  stopp_id: null, manuell: true, kunde_nr: '10511', kunde_name: 'Landgasthof Seeblick', kunde_adresse: 'Seestr. 2, 83370 Seeon',
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: null, geliefert: 1, leergut: 1 }], ...nutzdaten,
});

test('ohne Bestellung (#646): Beleg hängt an der Tour und trägt Kunde, Adresse und Kennzeichen aus dem Ereignis', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  const { daten } = await senden([ohneBestellung('LS-T1-0004')]);
  assert.deepEqual(daten.ergebnisse.map((r) => [r.status, r.markierung]), [['ok', undefined]], 'gültig, ohne Markierung');
  const b = store.belege[0];
  assert.deepEqual([b.tourId, b.stoppId, b.manuell, b.kundeNr, b.kundeName, b.kundeAdresse],
    [1, null, true, '10511', 'Landgasthof Seeblick', 'Seestr. 2, 83370 Seeon']);
  assert.equal(store.belegPositionen[0].soll, null);
  assert.deepEqual(store.stopps.map((s) => s.status), ['offen', 'offen', 'offen', 'offen'], 'kein Stopp wird angefasst oder angelegt');
  assert.equal(store.stopps.length, 4);
  assert.equal(daten.lsStand, 4);
  // /heute gibt den Beleg nicht als Stopp zurück: Er stünde auf dem Gerät sonst doppelt.
  assert.deepEqual((await rufe('/heute')).daten.touren[0].stopps.map((s) => s.id), ['11', '12', '13']);
});

test('ohne Bestellung (#646): Kundennummer als Zahl, zu lange Texte gekürzt, Leeres wird null', async () => {
  await senden([ohneBestellung('LS-T1-0004', { kunde_nr: 10511, kunde_name: 'x'.repeat(200), kunde_adresse: '   ' })]);
  const b = store.belege[0];
  assert.deepEqual([b.kundeNr, b.kundeName.length, b.kundeAdresse], ['10511', 160, null]);
});

test('ohne Bestellung (#646): mit Stopp gilt der Kunde des Stopps; ohne Kennzeichen nimmt das Tablet keinen Kunden an', async () => {
  await senden([ohneBestellung('LS-T1-0004', { stopp_id: '12' }), ohneBestellung('LS-T1-0005', { manuell: undefined }), ohneBestellung('LS-T1-0006', { manuell: 'ja' })]);
  const [mitStopp, ohneKennzeichen, falschesKennzeichen] = store.belege;
  assert.deepEqual([mitStopp.stoppId, mitStopp.manuell, mitStopp.kundeNr, mitStopp.kundeName], [12, false, '10002', null]);
  assert.deepEqual([ohneKennzeichen.manuell, ohneKennzeichen.kundeNr, ohneKennzeichen.kundeName], [false, null, null]);
  assert.deepEqual([falschesKennzeichen.manuell, falschesKennzeichen.kundeNr], [false, null], 'nur manuell: true zählt');
});

test('ohne Bestellung (#646): nach Büro-Ende, bei unbekannter Tour und ganz ohne Tour angenommen, Kunde bleibt', async () => {
  Object.assign(store.touren[0], { status: 'beendet', beendet_durch: 'buero', geraet_id: 1 });
  const { daten } = await senden([ohneBestellung('LS-T1-0004'), ohneBestellung('LS-T1-0005', { tour_id: '999' }), ohneBestellung('LS-T1-0006', { tour_id: null })]);
  assert.deepEqual(daten.ergebnisse.map((r) => [r.status, r.markierung]), [['ok', 'nach_buero_ende'], ['ok', 'tour_unbekannt'], ['ok', 'ohne_tour']]);
  assert.deepEqual(store.belege.map((b) => [b.manuell, b.kundeNr]), [[true, '10511'], [true, '10511'], [true, '10511']]);
});

test('ohne Bestellung (#646): am Lager bleibt alles wie bisher (Nummer ja, kein Kennzeichen, kein Name)', async () => {
  const ls = ev('beleg.erstellt', {
    ls_nummer: 'LS-L1-0001', tour_id: null, stopp_id: null, erstellt_am: new Date(uhrMs).toISOString(), unterzeichner: 'A. Seeblick', belegart: 'LS',
    manuell: true, kunde_nr: '10511', kunde_name: 'Landgasthof Seeblick', kunde_adresse: 'Seestr. 2', verkaeufer: 'M. Huber',
    positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: null, geliefert: 1, leergut: 1 }],
  }, { geraet: 'L1' });
  await senden([ls], 'lager');
  const b = store.belege[0];
  assert.deepEqual([b.manuell, b.kundeNr, b.kundeName, b.kundeAdresse], [false, '10511', null, null]);
});

// ── Kundenstamm für Fahrer-Tablet und Notfall-Handy (#612) ───────────────────
test('kundenstamm (#612): Tablet und Notfall-Handy bekommen den ganzen Stamm im eigenen Feld, Kunden der Tour bleiben', async () => {
  for (const fahrer of ['sepp', 'sepp-handy']) {
    const { status, daten } = await rufe('/heute', { fahrer });
    assert.equal(status, 200);
    assert.deepEqual(daten.kundenstamm, {
      stand: STAMM_STAND,
      kunden: [
        { id: '10511', name: 'Landgasthof Seeblick', adresse: 'Seestr. 2, 83370 Seeon', barzahler: true, aktiv: true },
        { id: '10234', name: 'Metallbau Obermaier', adresse: null, barzahler: null, aktiv: true },
      ],
    }, fahrer);
  }
  const tablet = (await rufe('/heute')).daten;
  assert.deepEqual(tablet.kunden.map((k) => k.id), ['10001', '10002'], 'kunden = Kunden der Stopps, mit Hinweisen');
  assert.equal(tablet.kunden[1].hinweise, 'Hintereingang');
});

test('kundenstamm (#612): hat das Gerät schon diesen Stand, fehlt das Feld; bei anderem Stand kommt der ganze Stamm', async () => {
  const gleich = (await rufe(`/heute?kundenstammStand=${encodeURIComponent(STAMM_STAND)}`)).daten;
  assert.equal('kundenstamm' in gleich, false, 'unverändert: Feld fehlt, nicht null (null hieße löschen)');
  assert.deepEqual(gleich.touren.map((t) => t.id), ['1'], 'Touren kommen trotzdem');

  const alt = (await rufe(`/heute?kundenstammStand=${encodeURIComponent('2026-11-12T04:00:00.000Z')}`)).daten;
  assert.equal(alt.kundenstamm.stand, STAMM_STAND);
  assert.equal(alt.kundenstamm.kunden.length, 2);
  assert.equal(alt.kundenstamm.voll, undefined, 'immer der volle Stamm, „nur Änderungen“ gibt es noch nicht');
});

test('kundenstamm (#612): Shop nicht erreichbar oder zu langsam → Feld fehlt, Touren laden trotzdem', async () => {
  const fehler = console.error;
  const meldungen = [];
  console.error = (...a) => meldungen.push(a.join(' '));
  try {
    stammMitStand = async () => { throw new Error('Shop-API 502'); };
    const kaputt = await rufe('/heute');
    assert.equal(kaputt.status, 200);
    assert.equal('kundenstamm' in kaputt.daten, false);
    assert.deepEqual(kaputt.daten.touren.map((t) => t.id), ['1']);

    stammMitStand = () => new Promise((r) => setTimeout(() => r({ stand: STAMM_STAND, kunden: KUNDENSTAMM }), 400));
    const start = Date.now();
    const langsam = await rufe('/heute');
    assert.equal(langsam.status, 200);
    assert.equal('kundenstamm' in langsam.daten, false);
    assert.ok(Date.now() - start < 350, 'wartet nur die Frist ab (im Test 50 ms), nicht auf den Shop');
    assert.deepEqual(meldungen.map((m) => /T1: Kundenstamm nicht geliefert \((.+)\)/.exec(m)?.[1]), ['Shop-API 502', 'keine Antwort nach 50 ms']);
  } finally {
    console.error = fehler;
  }
});

test('kundenstamm (#612): ohne Stand vom Portal kommt der Stamm immer; das Lager bekommt ihn weiter in „kunden“', async () => {
  stammMitStand = async () => ({ stand: null, kunden: KUNDENSTAMM });
  const d = (await rufe('/heute?kundenstammStand=irgendwas')).daten;
  assert.equal(d.kundenstamm.stand, null);
  assert.equal(d.kundenstamm.kunden.length, 2);

  const lager = (await rufe('/heute', { fahrer: 'lager' })).daten;
  assert.equal('kundenstamm' in lager, false);
  assert.deepEqual(lager.kunden.map((k) => k.id), ['10511', '10234']);
});

test('ereignisse: nicht angetroffen ändert einen belieferten Stopp nicht', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' }), beleg('LS-T1-0004')]);
  const { daten } = await senden([ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '11' })]);
  assert.equal(daten.ergebnisse[0].status, 'ok');
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('ereignisse: fachliche Ablehnungen werden gespeichert und blockieren den Rest nicht', async () => {
  const fremd = ev('tour.gestartet', { tour_id: '4' });
  const entwurf = ev('tour.gestartet', { tour_id: '2' });
  const typ = ev('tour.pausiert', { tour_id: '1' });
  const geraet = ev('tour.gestartet', { tour_id: '1' }, { geraet: 'T9' });
  const stopp = ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '51' });
  const ok = ev('tour.gestartet', { tour_id: '1' });
  const { daten } = await senden([fremd, entwurf, typ, geraet, stopp, ok]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.code || r.status), ['fremde_tour', 'nicht_freigegeben', 'typ_unbekannt', 'falsches_geraet', 'stopp_unbekannt', 'ok']);
  assert.ok(daten.ergebnisse.slice(0, 5).every((r) => r.status === 'fehler' && r.meldung));
  assert.equal(store.ereignisse.filter((e) => e.status === 'fehler').length, 5, 'fürs Büro sichtbar');
  assert.equal(store.touren.find((x) => x.id === 1).status, 'unterwegs');
});

test('ereignisse: abgelehntes Ereignis wird bei erneutem Senden neu bewertet', async () => {
  const start = ev('tour.gestartet', { tour_id: '2' });
  let { daten } = await senden([start]);
  assert.equal(daten.ergebnisse[0].code, 'nicht_freigegeben');
  store.touren.find((x) => x.id === 2).status = 'freigegeben';
  ({ daten } = await senden([start]));
  assert.deepEqual(daten.ergebnisse, [{ id: start.id, status: 'ok' }]);
  assert.equal(store.ereignisse.length, 1);
  assert.equal(store.ereignisse[0].status, 'ok');
});

test('ereignisse: Tour auf anderem Gerät kann nicht gestartet werden', async () => {
  const { daten } = await senden([ev('tour.gestartet', { tour_id: '5' })]);
  assert.equal(daten.ergebnisse[0].code, 'tour_auf_anderem_geraet');
});

test('ereignisse: LS-Nummer schon vergeben (andere UUID) → Fehler, Original bleibt gespeichert', async () => {
  await senden([beleg('LS-T1-0004')]);
  const zweiter = beleg('LS-T1-0004', { stopp_id: '13' });
  const { daten } = await senden([zweiter]);
  assert.equal(daten.ergebnisse[0].code, 'ls_doppelt');
  assert.equal(store.belege.length, 1);
  const gespeichert = store.ereignisse.find((e) => e.uuid === zweiter.id);
  assert.equal(gespeichert.status, 'fehler');
  assert.equal(JSON.parse(gespeichert.payload).unterschrift_png, 'iVBORw0KGgo=', 'Unterschrift geht nicht verloren');
});

test('ereignisse: Beleg mit fremder Kennung oder ohne Positionen wird abgelehnt', async () => {
  const fremd = beleg('LS-T2-0001');
  const leer = beleg('LS-T1-0010', { positionen: [] });
  const format = beleg('LS-T1-12');
  const { daten } = await senden([fremd, leer, format]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.code), ['ls_fremde_kennung', 'ungueltig', 'ls_ungueltig']);
  assert.equal(store.belege.length, 0);
});

const zuladung = (nutzdaten = {}, opt) => ev('tour.zugeladen', {
  tour_id: '1', zugeladen_am: new Date(uhrMs).toISOString(), adr_punkte: 66,
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 6, leergutAb: 4 }], ...nutzdaten,
}, opt);

test('zugeladen (#616): bei laufender Tour gebucht, Original bleibt, Tour und Stopps unverändert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  const vorher = JSON.stringify([store.touren, store.stopps]);
  const z = zuladung();
  const { daten } = await senden([z]);
  assert.deepEqual(daten.ergebnisse, [{ id: z.id, status: 'ok' }]);
  assert.equal(JSON.stringify([store.touren, store.stopps]), vorher);
  const gespeichert = store.ereignisse.find((e) => e.uuid === z.id);
  assert.equal(gespeichert.typ, 'tour.zugeladen');
  assert.equal(gespeichert.tourId, 1);
  assert.deepEqual(JSON.parse(gespeichert.payload), z, 'Ereignis bleibt im Original erhalten');
  assert.equal(store.belege.length, 0);
});

test('zugeladen (#616): gleiche UUID noch einmal ist doppelt', async () => {
  const z = zuladung();
  await senden([z]);
  const { daten } = await senden([z]);
  assert.deepEqual(daten.ergebnisse, [{ id: z.id, status: 'doppelt' }]);
  assert.equal(store.ereignisse.length, 1);
});

test('zugeladen (#616): fremde Tour und formale Fehler werden abgelehnt', async () => {
  const fremd = zuladung({ tour_id: '4' });
  const leer = zuladung({ positionen: [] });
  const ohne = zuladung({ positionen: undefined });
  const text = zuladung({ positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 'viel', leergutAb: 0 }] });
  const negativ = zuladung({ positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 0, leergutAb: -1 }] });
  const { daten } = await senden([fremd, leer, ohne, text, negativ]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.code), ['fremde_tour', 'ungueltig', 'ungueltig', 'ungueltig', 'ungueltig']);
  assert.ok(daten.ergebnisse.every((r) => r.status === 'fehler'));
});

test('zugeladen (#616): nach Tour-Ende, Büro-Ende oder Übergabe angenommen und markiert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' }), ev('tour.beendet', { tour_id: '1' })]);
  const nachEnde = zuladung();
  assert.deepEqual((await senden([nachEnde])).daten.ergebnisse, [{ id: nachEnde.id, status: 'ok' }]);

  store.touren.find((x) => x.id === 1).beendet_durch = 'buero';
  const nachBuero = zuladung();
  assert.deepEqual((await senden([nachBuero])).daten.ergebnisse, [{ id: nachBuero.id, status: 'ok', markierung: 'nach_buero_ende' }]);

  store.touren.find((x) => x.id === 1).geraet_id = 2;
  const nachUebergabe = zuladung();
  assert.deepEqual((await senden([nachUebergabe])).daten.ergebnisse, [{ id: nachUebergabe.id, status: 'ok', markierung: 'nach_uebergabe' }]);
  assert.equal(store.touren.find((x) => x.id === 1).status, 'beendet');
});

test('ereignisse: ohne UUID nur gemeldet, nicht gespeichert; falsches Format 400; ohne Anmeldung 401', async () => {
  const { daten } = await senden([{ typ: 'tour.gestartet', tour_id: '1' }, { id: 'abc' }]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.code), ['ungueltig', 'ungueltig']);
  assert.equal(store.ereignisse.length, 0);
  assert.equal((await rufe('/ereignisse', { body: { foo: 1 } })).status, 400);
  assert.equal((await rufe('/ereignisse', { fahrer: 'niemand', body: { ereignisse: [] } })).status, 401);
});

test('heute: inaktive Artikel kommen nur mit, wenn eine Tourposition sie noch braucht (#552)', async () => {
  const s = store;
  s.artikelListe.push(
    { artikel_nr: 'ALT1', bezeichnung: 'Ausgelaufen, in Tour', aktiv: 0 },
    { artikel_nr: 'ALT2', bezeichnung: 'Ausgelaufen, nirgends', aktiv: 0 },
  );
  s.positionen.push({ id: 199, stopp_id: 11, artikel_nr: 'ALT1', soll_menge: '1.00' });
  const { daten } = await rufe('/heute');
  const ids = daten.artikel.map((a) => a.id);
  assert.ok(ids.includes('ALT1'));
  assert.ok(!ids.includes('ALT2'));
  assert.equal(daten.artikel.find((a) => a.id === 'ALT1').aktiv, false);
});

// ── Artikelstamm nur bei Änderung (#626), Leergewicht (#572), App-Version (#666) ──────────────────────────
test('heute (#626): gleicher artikelStand → Feld artikel fehlt, Stand kommt trotzdem; anderer Stand → ganze Liste', async () => {
  const erst = (await rufe('/heute')).daten;
  assert.match(erst.artikelStand, /^a1-[0-9a-f]{24}$/);
  assert.equal(erst.artikel.length, 2);

  const gleich = (await rufe(`/heute?artikelStand=${encodeURIComponent(erst.artikelStand)}`)).daten;
  assert.equal(gleich.artikelStand, erst.artikelStand);
  assert.ok(!('artikel' in gleich), 'Feld fehlt ganz (eine leere Liste würde den Stamm auf dem Gerät leeren)');
  assert.equal(gleich.touren.length, 1, 'der Rest der Antwort bleibt');

  const alt = (await rufe('/heute?artikelStand=a1-veraltet')).daten;
  assert.equal(alt.artikel.length, 2);
  assert.equal(alt.artikelStand, erst.artikelStand);
});

test('heute (#626): Stand ändert sich, wenn ein Artikel inaktiv wird, gelöscht wird oder ein Feld sich ändert', async () => {
  const stand = async () => (await rufe('/heute')).daten.artikelStand;
  store.artikelListe.push({ artikel_nr: 'T010', bezeichnung: 'Argon 10 l', aktiv: 1 });
  const s0 = await stand();

  store.artikelListe.find((a) => a.artikel_nr === 'T010').preis_netto_cent = 4500;
  const s1 = await stand();
  assert.notEqual(s1, s0, 'Preisänderung');

  store.artikelListe.find((a) => a.artikel_nr === 'T010').aktiv = 0;
  const s2 = await stand();
  assert.notEqual(s2, s1, 'inaktiv gesetzt: fällt aus der Liste, ohne dass sich ein geaendert_am der übrigen ändert');

  store.artikelListe = store.artikelListe.filter((a) => a.artikel_nr !== 'T010');
  assert.equal(await stand(), s2, 'gleiche Liste, gleicher Stand');
  store.artikelListe = store.artikelListe.filter((a) => a.artikel_nr !== 'T002');
  assert.notEqual(await stand(), s2, 'gelöscht');
});

test('heute (#626): Lager-Gerät lässt artikel bei gleichem Stand genauso weg', async () => {
  const erst = (await rufe('/heute', { fahrer: 'lager' })).daten;
  assert.ok(erst.artikel.length > 0);
  const gleich = (await rufe(`/heute?artikelStand=${encodeURIComponent(erst.artikelStand)}`, { fahrer: 'lager' })).daten;
  assert.equal(gleich.artikelStand, erst.artikelStand);
  assert.ok(!('artikel' in gleich));
  assert.equal(gleich.kunden.length, 2);
});

test('heute (#572): leergewichtKg als Zahl oder null, eine Änderung ändert artikelStand', async () => {
  const vorher = (await rufe('/heute')).daten;
  assert.equal(vorher.artikel.find((a) => a.id === '7801200').leergewichtKg, null);
  store.artikelListe.find((a) => a.artikel_nr === '7801200').leergewicht_kg = '12.50';
  const nachher = (await rufe(`/heute?artikelStand=${encodeURIComponent(vorher.artikelStand)}`)).daten;
  assert.notEqual(nachher.artikelStand, vorher.artikelStand);
  assert.equal(nachher.artikel.find((a) => a.id === '7801200').leergewichtKg, 12.5);
});

test('heute (#666): Feld app mit der neuesten Version, sonst null; ein Lesefehler lässt den Abruf nicht scheitern', async () => {
  assert.equal((await rufe('/heute')).daten.app, null);
  const app = { versionCode: 38, versionName: '0.11.0', url: 'https://randlweb.de/fahrer-app' };
  neuesteApp = async () => app;
  assert.deepEqual((await rufe('/heute')).daten.app, app);
  assert.deepEqual((await rufe('/heute', { fahrer: 'lager' })).daten.app, app, 'Lager-Gerät genauso');
  neuesteApp = async () => { throw new Error('DB weg'); };
  const { status, daten } = await rufe('/heute');
  assert.equal(status, 200);
  assert.equal(daten.app, null);
});

// ── Lagerverkauf (#516) ──────────────────────────────────────────────────────
const barverkauf = (nr, nutzdaten = {}) => ev('beleg.erstellt', {
  ls_nummer: nr, tour_id: null, stopp_id: null, erstellt_am: new Date(uhrMs).toISOString(), unterzeichner: null, belegart: 'BV',
  kunde_nr: null, verkaeufer: 'M. Huber', zahlart: 'bar',
  summen: { nettoCent: 6030, saetze: [{ satz: 19, nettoCent: 6030, mwstCent: 1146 }], mwstCent: 1146, bruttoCent: 7176 },
  positionen: [
    { artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: null, geliefert: 2, leergut: 2, preisNettoCent: 2390, mwstSatz: 19 },
    { artikelId: 'SCHL15', bezeichnung: 'Gasschlauch 1,5 m', soll: null, geliefert: 1, leergut: 0, preisNettoCent: 1250, mwstSatz: 19 },
  ],
  ...nutzdaten,
}, { geraet: 'L1' });
const storno = (nr, nutzdaten = {}, optionen = {}) => ev('beleg.storniert', {
  ls_nummer: nr, storniert_am: new Date(uhrMs).toISOString(), grund: 'Falscher Artikel erfasst', verkaeufer: 'M. Huber', ...nutzdaten,
}, { geraet: 'L1', ...optionen });

test('lager (#516): heute ohne Touren, mit ganzem Kundenstamm, Artikeln, BV-Stand und Sonder-PIN nur als Hash', async () => {
  store.einstellungen.storno_pin = JSON.stringify({ verfahren: 'pbkdf2-sha256', runden: 100000, salz: 'ab', hash: 'cd', gesetztAm: 'x', gesetztVon: 'Klaus' });
  const { status, daten } = await rufe('/heute', { fahrer: 'lager' });
  assert.equal(status, 200, JSON.stringify(daten));
  assert.deepEqual(daten.touren, []);
  assert.deepEqual(daten.geraet, { kennung: 'L1', lsStand: 0, bvStand: 0 });
  assert.deepEqual(daten.kunden.map((k) => k.id), ['10511', '10234']);
  assert.ok(daten.artikel.length > 0);
  assert.deepEqual(daten.stornoPin, { verfahren: 'pbkdf2-sha256', runden: 100000, salz: 'ab', hash: 'cd' }, 'nur Hash, nicht wer und wann');

  store.einstellungen = {};
  assert.equal((await rufe('/heute', { fahrer: 'lager' })).daten.stornoPin, null);
  assert.equal((await rufe('/heute')).daten.stornoPin, undefined, 'Tablet bekommt keine PIN');
});

test('lager (#516): Barverkauf mit Preisen, Verkäufer und Summen, BV-Stand steigt, LS-Stand bleibt', async () => {
  const { daten } = await senden([barverkauf('BV-L1-0001')], 'lager');
  assert.equal(daten.ergebnisse[0].status, 'ok', JSON.stringify(daten.ergebnisse[0]));
  assert.equal(daten.ergebnisse[0].markierung, 'ohne_tour');
  assert.equal(daten.bvStand, 1);
  assert.equal(daten.lsStand, 0);
  const b = store.belege[0];
  assert.equal(b.belegart, 'BV');
  assert.equal(b.employeeId, null);
  assert.equal(b.verkaeufer, 'M. Huber');
  assert.equal(b.zahlart, 'bar');
  assert.equal(b.summeNettoCent, 6030);
  assert.equal(b.summeBruttoCent, 7176);
  assert.equal(b.kundeNr, null);
  assert.deepEqual(store.belegPositionen.map((p) => [p.artikelNr, p.preisNettoCent, p.mwstSatz]), [['7801200', 2390, 19], ['SCHL15', 1250, 19]]);
  assert.equal(store.ereignisse[0].employeeId, null);
});

test('lager (#516): Lieferschein am Lager übernimmt die Kundennummer aus dem Ereignis', async () => {
  const ls = ev('beleg.erstellt', {
    ls_nummer: 'LS-L1-0001', tour_id: null, stopp_id: null, erstellt_am: new Date(uhrMs).toISOString(), unterzeichner: 'A. Seeblick',
    belegart: 'LS', kunde_nr: '10511', verkaeufer: 'M. Huber', zahlart: null, summen: null, unterschrift_png: 'iVBORw0KGgo=',
    positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: null, geliefert: 1, leergut: 1 }],
  }, { geraet: 'L1' });
  const { daten } = await senden([ls], 'lager');
  assert.equal(daten.ergebnisse[0].status, 'ok', JSON.stringify(daten.ergebnisse[0]));
  assert.equal(daten.lsStand, 1);
  const b = store.belege[0];
  assert.deepEqual([b.belegart, b.kundeNr, b.verkaeufer, b.zahlart, b.summeBruttoCent], ['LS', '10511', 'M. Huber', null, null]);
});

test('lager (#516): Barverkauf ohne Tour nur vom Lager-Gerät; Tablet übernimmt keine kunde_nr aus dem Ereignis', async () => {
  const vomTablet = { ...barverkauf('BV-T1-0001'), geraet: 'T1' };
  const { daten } = await senden([vomTablet]);
  assert.equal(daten.ergebnisse[0].code, 'bv_nur_lager');

  const ohneTour = beleg('LS-T1-0004', { tour_id: null, stopp_id: null, kunde_nr: '99999', verkaeufer: 'X' });
  assert.equal((await senden([ohneTour])).daten.ergebnisse[0].status, 'ok');
  const b = store.belege.find((x) => x.lsNummer === 'LS-T1-0004');
  assert.deepEqual([b.kundeNr, b.verkaeufer], [null, null]);
});

test('lager (#516): Storno am selben Tag, nur einmal, Beleg bleibt bestehen', async () => {
  await senden([barverkauf('BV-L1-0001')], 'lager');
  uhrMs += 2 * 60 * 60 * 1000;
  const { daten } = await senden([storno('BV-L1-0001')], 'lager');
  assert.equal(daten.ergebnisse[0].status, 'ok', JSON.stringify(daten.ergebnisse[0]));
  const b = store.belege[0];
  assert.equal(b.stornoGrund, 'Falscher Artikel erfasst');
  assert.equal(b.stornoVerkaeufer, 'M. Huber');
  assert.ok(b.storniertAm instanceof Date);
  assert.equal(store.belege.length, 1, 'Barverkauf bleibt gespeichert');

  const nochmal = await senden([storno('BV-L1-0001')], 'lager');
  assert.equal(nochmal.daten.ergebnisse[0].code, 'schon_storniert');
});

test('lager (#516): Verkauf und Storno im selben Stapel werden der Reihe nach gebucht', async () => {
  const v = barverkauf('BV-L1-0002');
  const s = storno('BV-L1-0002');
  const { daten } = await senden([s, v], 'lager');
  assert.deepEqual(daten.ergebnisse.map((r) => r.status), ['ok', 'ok']);
  assert.ok(store.belege[0].storniertAm);
});

test('lager (#516): Storno abgelehnt – am nächsten Tag, fremdes Gerät, Lieferschein, unbekannt, ohne Grund, vom Tablet', async () => {
  await senden([barverkauf('BV-L1-0001')], 'lager');
  const morgen = storno('BV-L1-0001', { storniert_am: new Date(uhrMs + 24 * 60 * 60 * 1000).toISOString() });
  const fremd = storno('BV-L1-0001', {}, { geraet: 'L2' });
  const ls = storno('LS-L1-0001');
  const unbekannt = storno('BV-L1-0099');
  const ohneGrund = storno('BV-L1-0001', { grund: '  ' });
  const r1 = await senden([morgen, ls, unbekannt, ohneGrund], 'lager');
  assert.deepEqual(r1.daten.ergebnisse.map((r) => r.code), ['storno_zu_spaet', 'ls_ungueltig', 'beleg_unbekannt', 'ungueltig']);
  const r2 = await senden([fremd], 'lager2');
  assert.equal(r2.daten.ergebnisse[0].code, 'ls_fremde_kennung');
  const r3 = await senden([{ ...storno('BV-L1-0001'), geraet: 'T1' }]);
  assert.equal(r3.daten.ergebnisse[0].code, 'bv_nur_lager');
  assert.equal(store.belege[0].storniertAm, undefined);
});

test('lager (#516): Tagesgrenze in deutscher Zeit – 23:30 und 00:30 sind verschiedene Tage', async () => {
  uhrMs = Date.UTC(2026, 10, 13, 22, 30, 0); // 23:30 in Bayern
  await senden([barverkauf('BV-L1-0001')], 'lager');
  const nachMitternacht = storno('BV-L1-0001', { storniert_am: new Date(Date.UTC(2026, 10, 13, 23, 30, 0)).toISOString() });
  assert.equal((await senden([nachMitternacht], 'lager')).daten.ergebnisse[0].code, 'storno_zu_spaet');
});

// ── Quittung von der Tour (#558) ─────────────────────────────────────────────
// Barzahler: Das Fahrer-Gerät schickt statt des Lieferscheins eine BV-Nummer aus seinem eigenen BV-Nummernkreis.
const quittung = (nr, nutzdaten = {}) => ev('beleg.erstellt', {
  ls_nummer: nr, belegart: 'BV', tour_id: '1', stopp_id: '11', erstellt_am: new Date(uhrMs).toISOString(), unterzeichner: 'Huber',
  unterschrift_png: 'iVBORw0KGgo=', zahlart: 'bar',
  summen: { nettoCent: 5852, saetze: [{ satz: 19, nettoCent: 5852, mwstCent: 1112 }], mwstCent: 1112, bruttoCent: 6964 },
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: 2, geliefert: 2, leergut: 2, preisNettoCent: 2926, mwstSatz: 19 }],
  ...nutzdaten,
});

test('quittung (#558): BV vom Fahrer-Tablet mit Stopp – Kunde aus dem Stopp, bar, Summen, Preise, Stopp beliefert', async () => {
  const { daten } = await senden([ev('tour.gestartet', { tour_id: '1' }), quittung('BV-T1-0001')]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.status), ['ok', 'ok'], JSON.stringify(daten.ergebnisse));
  assert.equal(daten.ergebnisse[1].markierung, undefined, 'reguläre Quittung trägt keine Markierung');
  assert.equal(daten.bvStand, 1);
  assert.equal(daten.lsStand, 3, 'LS-Stand bleibt');
  const b = store.belege[0];
  assert.deepEqual(
    [b.lsNummer, b.belegart, b.tourId, b.stoppId, b.kundeNr, b.manuell, b.zahlart, b.summeNettoCent, b.summeBruttoCent, b.employeeId, b.verkaeufer, b.unterzeichner],
    ['BV-T1-0001', 'BV', 1, 11, '10001', false, 'bar', 5852, 6964, 7, null, 'Huber']);
  assert.equal(b.unterschriftPng, 'iVBORw0KGgo=');
  assert.deepEqual(store.belegPositionen.map((p) => [p.artikelNr, p.geliefert, p.leergut, p.preisNettoCent, p.mwstSatz]), [['7801200', 2, 2, 2926, 19]]);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
  assert.equal(store.ereignisse.find((e) => e.typ === 'beleg.erstellt').stoppId, 11);
});

test('quittung (#558): Kunde kommt aus dem Stopp, nicht aus dem Ereignis', async () => {
  await senden([quittung('BV-T1-0001', { kunde_nr: '99999', kunde_name: 'Fremd', verkaeufer: 'X' })]);
  const b = store.belege[0];
  assert.deepEqual([b.kundeNr, b.kundeName, b.verkaeufer], ['10001', null, null]);
});

test('quittung (#558): BV ohne Bestellung (manuell) – Kunde, Name und Adresse aus dem Ereignis, kein Stopp geändert', async () => {
  const q = quittung('BV-T1-0001', { stopp_id: null, manuell: true, kunde_nr: '10511', kunde_name: 'Landgasthof Seeblick', kunde_adresse: 'Seestr. 2, 83370 Seeon',
    positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', soll: null, geliefert: 2, leergut: 0, preisNettoCent: 2926, mwstSatz: 19 }] });
  const { daten } = await senden([q]);
  assert.equal(daten.ergebnisse[0].status, 'ok', JSON.stringify(daten.ergebnisse[0]));
  const b = store.belege[0];
  assert.deepEqual(
    [b.belegart, b.tourId, b.stoppId, b.manuell, b.kundeNr, b.kundeName, b.kundeAdresse, b.zahlart, b.summeBruttoCent],
    ['BV', 1, null, true, '10511', 'Landgasthof Seeblick', 'Seestr. 2, 83370 Seeon', 'bar', 6964]);
  assert.deepEqual(store.stopps.map((s) => s.status), ['offen', 'offen', 'offen', 'offen']);
  assert.equal(daten.bvStand, 1);
});

test('quittung (#558): BV ohne Tour vom Fahrer-Gerät bleibt abgelehnt, auch mit manuell und vom Notfall-Handy', async () => {
  const ohneTour = quittung('BV-T1-0001', { tour_id: null, stopp_id: null });
  const ohneTourManuell = quittung('BV-T1-0002', { tour_id: null, stopp_id: null, manuell: true, kunde_nr: '10511', kunde_name: 'Landgasthof Seeblick' });
  const { daten } = await senden([ohneTour, ohneTourManuell]);
  assert.deepEqual(daten.ergebnisse.map((r) => [r.status, r.code]), [['fehler', 'bv_nur_lager'], ['fehler', 'bv_nur_lager']]);
  const handy = await senden([{ ...quittung('BV-HSEPP-0001', { tour_id: null, stopp_id: null }), geraet: 'HSEPP' }], 'sepp-handy');
  assert.equal(handy.daten.ergebnisse[0].code, 'bv_nur_lager');
  assert.equal(store.belege.length, 0);
  assert.equal(daten.bvStand, 0, 'abgelehnt: der Zähler bleibt');
  assert.deepEqual(store.ereignisse.map((e) => e.status), ['fehler', 'fehler', 'fehler'], 'abgelehnte Ereignisse bleiben fürs Büro sichtbar');
});

test('quittung (#558): BV-Stand geht an Fahrer-Geräte – /heute und Antwort auf Ereignisse, höchste Nummer zählt', async () => {
  assert.equal((await rufe('/heute')).daten.geraet.bvStand, 0);
  const { daten } = await senden([quittung('BV-T1-0007'), quittung('BV-T1-0005', { stopp_id: '12' })]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.status), ['ok', 'ok'], JSON.stringify(daten.ergebnisse));
  assert.equal(daten.bvStand, 7);
  assert.deepEqual((await rufe('/heute')).daten.geraet, { kennung: 'T1', lsStand: 3, bvStand: 7, tbStand: 0 }, 'ein neu installiertes Tablet macht bei 8 weiter');
  // Eigener Nummernkreis je Gerät: Das Notfall-Handy zählt für sich.
  assert.equal((await rufe('/heute', { fahrer: 'sepp-handy' })).daten.geraet.bvStand, 0);
  const doppelt = await senden([quittung('BV-T1-0007', { stopp_id: '13' })]);
  assert.equal(doppelt.daten.ergebnisse[0].code, 'ls_doppelt', 'dieselbe BV-Nummer ein zweites Mal wird nicht gebucht');
});

test('quittung (#558): LS und BV am selben Gerät zählen getrennt', async () => {
  const { daten } = await senden([beleg('LS-T1-0004', { stopp_id: '12' }), quittung('BV-T1-0001')]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.status), ['ok', 'ok']);
  assert.deepEqual([daten.lsStand, daten.bvStand], [4, 1]);
  assert.deepEqual(store.belege.map((b) => [b.belegart, b.zahlart, b.summeBruttoCent]), [['LS', null, null], ['BV', 'bar', 6964]]);
});

test('quittung (#558): unterschriebene Quittung wird nie verworfen – unbekannte Tour, fremder Stopp und Tour nach Büro-Ende werden markiert', async () => {
  const unbekannt = await senden([quittung('BV-T1-0001', { tour_id: '999' })]);
  assert.deepEqual([unbekannt.daten.ergebnisse[0].status, unbekannt.daten.ergebnisse[0].markierung], ['ok', 'tour_unbekannt']);
  assert.deepEqual([store.belege[0].tourId, store.belege[0].kundeNr], [null, null]);

  const fremderStopp = await senden([quittung('BV-T1-0002', { stopp_id: '51' })]);
  assert.equal(fremderStopp.daten.ergebnisse[0].status, 'ok');
  assert.deepEqual([store.belege[1].tourId, store.belege[1].stoppId, store.belege[1].kundeNr], [1, null, null], 'Stopp einer anderen Tour zählt nicht');

  Object.assign(store.touren.find((t) => t.id === 1), { status: 'beendet', beendet_durch: 'buero' });
  const spaet = await senden([quittung('BV-T1-0003')]);
  assert.deepEqual([spaet.daten.ergebnisse[0].status, spaet.daten.ergebnisse[0].markierung], ['ok', 'nach_buero_ende']);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('quittung (#558): Storno am Fahrer-Gerät gibt es nicht, die Quittung bleibt gültig', async () => {
  await senden([quittung('BV-T1-0001')]);
  const { daten } = await senden([ev('beleg.storniert', { ls_nummer: 'BV-T1-0001', storniert_am: new Date(uhrMs).toISOString(), grund: 'Falscher Betrag' })]);
  assert.equal(daten.ergebnisse[0].code, 'bv_nur_lager');
  assert.equal(store.belege[0].storniertAm, undefined);
});

// ── Übernahme aufs Notfall-Handy (#544, Konzept 6.1) ─────────────────────────
const uebernehmen = (tourId, fahrer = 'sepp-handy') => rufe(`/tour/${tourId}/uebernehmen`, { fahrer, body: {} });
const zuladungT1 = () => ev('tour.zugeladen', {
  tour_id: '1', zugeladen_am: new Date(uhrMs).toISOString(), adr_punkte: 33,
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 3, leergutAb: 1 }],
});

test('übernehmen (#544): Handy sieht die laufende Tour, holt sie und bekommt Stand, Belege und Zuladung vom Tablet', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' }), beleg('LS-T1-0004'), zuladungT1()]);
  store.geraete[0].gesehen = new Date(uhrMs);

  const vorher = (await rufe('/heute', { fahrer: 'sepp-handy' })).daten;
  assert.deepEqual(vorher.touren.map((t) => t.id), ['5']);
  assert.deepEqual(vorher.andereGeraete, [{ tourId: '1', name: 'Freitag Obing', kennung: 'T1', letzterKontakt: '2026-11-13T05:00:00.000Z', stopps: 3, erledigt: 1 }]);

  const r = await uebernehmen(1);
  assert.equal(r.status, 200);
  assert.deepEqual(r.daten, { tourId: '1', von: 'T1', letzterKontakt: '2026-11-13T05:00:00.000Z' });
  assert.deepEqual(store.protokoll, [{ tourId: 1, von: 'Sepp Huber', grund: 'T1 → HSEPP (Fahrer)' }]);

  const t = (await rufe('/heute', { fahrer: 'sepp-handy' })).daten.touren.find((x) => x.id === '1');
  assert.deepEqual(t.stopps.map((s) => s.status), ['beliefert', 'offen', 'offen']);
  assert.deepEqual(t.uebernommen, { von: 'T1', am: '2026-11-13T05:00:00.000Z', letzterKontakt: '2026-11-13T05:00:00.000Z' });
  assert.deepEqual(t.gebucht.belege, [{ lsNummer: 'LS-T1-0004', stoppId: '11', kennung: 'T1', positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', geliefert: 2, leergut: 2 }] }]);
  assert.deepEqual(t.gebucht.zuladungen.map((z) => z.positionen), [[{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', zugeladen: 3, leergutAb: 1 }]]);
});

test('übernehmen (#544): das alte Tablet lädt die Tour nicht mehr, seine Belege kommen trotzdem an', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  assert.deepEqual((await rufe('/tour/1/geraet')).daten, { tourId: '1', status: 'unterwegs', hier: true, kennung: 'T1' });
  await uebernehmen(1);
  assert.deepEqual((await rufe('/tour/1/geraet')).daten, { tourId: '1', status: 'unterwegs', hier: false, kennung: 'HSEPP' });

  const heute = (await rufe('/heute')).daten;
  assert.deepEqual(heute.touren, []);
  assert.deepEqual(heute.andereGeraete.map((x) => [x.tourId, x.kennung]), [['1', 'HSEPP'], ['5', 'HSEPP']]);

  const b = beleg('LS-T1-0004');
  const { daten } = await senden([b, ev('tour.beendet', { tour_id: '1' })]);
  assert.deepEqual(daten.ergebnisse[0], { id: b.id, status: 'ok', markierung: 'nach_uebergabe' });
  assert.equal(daten.ergebnisse[1].code, 'tour_auf_anderem_geraet');
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
  assert.equal(store.touren[0].status, 'unterwegs');
});

test('übernehmen (#544): das Handy fährt die Tour mit eigenen Nummern zu Ende', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  await uebernehmen(1);
  const b = beleg('LS-HSEPP-0001', { stopp_id: '12' });
  b.geraet = 'HSEPP';
  const { daten } = await senden([b, ev('tour.beendet', { tour_id: '1' }, { geraet: 'HSEPP' })], 'sepp-handy');
  assert.deepEqual(daten.ergebnisse.map((x) => [x.status, x.markierung]), [['ok', undefined], ['ok', undefined]]);
  assert.equal(store.touren[0].status, 'beendet');
});

test('übernehmen (#544): zweimal tippen gelingt und wird nur einmal protokolliert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  const erster = await uebernehmen(1);
  const zweiter = await uebernehmen(1);
  assert.equal(zweiter.status, 200);
  assert.deepEqual(zweiter.daten, erster.daten);
  assert.equal(store.protokoll.length, 1);
});

test('übernehmen (#544): nur eine eigene, laufende Tour von heute, nicht am Lager', async () => {
  assert.equal((await uebernehmen(1)).daten.code, 'nicht_gestartet');
  assert.equal((await uebernehmen(4)).status, 404, 'Tour eines anderen Fahrers');
  assert.equal((await uebernehmen(999)).status, 404);
  assert.equal((await uebernehmen('x')).status, 404);
  assert.equal((await uebernehmen(5, 'lager')).status, 404);
  assert.equal((await rufe('/tour/5/geraet', { fahrer: 'anna' })).status, 404);
  store.touren[0].status = 'beendet';
  assert.equal((await uebernehmen(1)).daten.code, 'status_unpassend');
  uhrMs += 24 * 3600 * 1000;
  assert.equal((await uebernehmen(5, 'sepp')).daten.code, 'nicht_heute');
  assert.equal(store.protokoll.length, 0);
});

test('übernehmen (#544): ändert sich die Tour im selben Moment, meldet das Portal das statt zu überschreiben', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  store.setzeGeraet = async () => false;
  const r = await uebernehmen(1);
  assert.equal(r.status, 409);
  assert.equal(r.daten.code, 'tour_geaendert');
});

test('schon erledigt (#544): Stopp wird beliefert, der spätere Beleg vom Tablet hängt sich an denselben Stopp', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  await uebernehmen(1);
  const e = ev('stopp.schon_erledigt', { tour_id: '1', stopp_id: '11' }, { geraet: 'HSEPP' });
  assert.deepEqual((await senden([e], 'sepp-handy')).daten.ergebnisse, [{ id: e.id, status: 'ok' }]);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
  assert.equal(store.belege.length, 0);

  const b = beleg('LS-T1-0004');
  assert.equal((await senden([b])).daten.ergebnisse[0].markierung, 'nach_uebergabe');
  assert.equal(store.belege[0].stoppId, 11);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('schon erledigt (#544): nur vom Gerät, auf dem die Tour läuft, und nur für ihre Stopps', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  await uebernehmen(1);
  const { daten } = await senden([ev('stopp.schon_erledigt', { tour_id: '1', stopp_id: '12' }), ev('stopp.schon_erledigt', { tour_id: '1', stopp_id: '51' })]);
  assert.equal(daten.ergebnisse[0].code, 'tour_auf_anderem_geraet');
  assert.equal(daten.ergebnisse[1].code, 'stopp_unbekannt');
  assert.equal(store.stopps.find((s) => s.id === 12).status, 'offen');
});

test('schon erledigt (#544): irrtümlich gemeldet, danach „nicht ausgeliefert“ gilt; mit Beleg bleibt der Stopp beliefert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  await uebernehmen(1);
  const vomHandy = (typ, stopp) => ev(typ, { tour_id: '1', stopp_id: stopp }, { geraet: 'HSEPP' });
  await senden([vomHandy('stopp.schon_erledigt', '11'), vomHandy('stopp.nicht_angetroffen', '11')], 'sepp-handy');
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'nicht_angetroffen');

  await senden([beleg('LS-T1-0004')]);
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert', 'der Beleg vom Tablet gewinnt');
  await senden([vomHandy('stopp.nicht_angetroffen', '11')], 'sepp-handy');
  assert.equal(store.stopps.find((s) => s.id === 11).status, 'beliefert');
});

test('übernehmen (#544): nach zwei Übergaben nennt /heute alle früheren Geräte und den ältesten letzten Kontakt', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  store.geraete[0].gesehen = new Date(uhrMs);
  store.geraete[1].gesehen = new Date(uhrMs + 3600 * 1000);
  await uebernehmen(1);
  store.geraete.push({ id: 5, kennung: 'T2', ls_stand: 0, bv_stand: 0 });
  await store.setzeGeraet({ tourId: 1, vonGeraetId: 2, nachGeraetId: 5, jetzt: new Date(uhrMs), von: 'Büro', grund: 'HSEPP → T2 (Büro)' });
  angemeldet.set('sepp-t2', { ...SEPP, geraetId: 5, kennung: 'T2' });
  let t = (await rufe('/heute', { fahrer: 'sepp-t2' })).daten.touren.find((x) => x.id === '1');
  assert.deepEqual([t.uebernommen.von, t.uebernommen.letzterKontakt], ['T1, HSEPP', '2026-11-13T05:00:00.000Z']);

  await uebernehmen(1, 'sepp');
  t = (await rufe('/heute')).daten.touren.find((x) => x.id === '1');
  assert.equal(t.uebernommen.von, 'HSEPP, T2', 'zurück auf T1: T1 selbst zählt nicht mit');
});

// ── Defekte tauschen (#734) ──────────────────────────────────────────────────
const tausch = (nutzdaten = {}, opt) => ev('stopp.tausch', {
  tour_id: '1', stopp_id: '11', getauscht_am: new Date(uhrMs).toISOString(),
  positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', voll: 1, defekt: 2 }], ...nutzdaten,
}, opt);
const stoppStatus = (nr) => store.stopps.find((s) => s.id === nr).status;

test('tausch (#734): ohne Beleg ist der Stopp erledigt, das Original bleibt, es entsteht kein Beleg', async () => {
  const x = tausch({ tb_nummer: 'TB-T1-0001', unterzeichner: 'Mekan', unterschrift_png: 'iVBORw0KGgo=' });
  const { daten } = await senden([ev('tour.gestartet', { tour_id: '1' }), x]);
  assert.deepEqual(daten.ergebnisse[1], { id: x.id, status: 'ok' });
  assert.equal(stoppStatus(11), 'beliefert');
  assert.equal(store.belege.length, 0, 'kein Beleg, also nichts für Lexware');
  assert.deepEqual(JSON.parse(store.ereignisse.find((e) => e.uuid === x.id).payload), x);
  assert.deepEqual([daten.lsStand, daten.bvStand, daten.tbStand], [3, 0, 1], 'nur der Stand der Tauschbelege steigt');
  assert.deepEqual((await senden([x])).daten.ergebnisse, [{ id: x.id, status: 'doppelt' }]);
});

test('tausch (#734): „nicht ausgeliefert“ danach ändert nichts, vorher gilt der Tausch', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' }), tausch(), ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '11' })]);
  assert.equal(stoppStatus(11), 'beliefert');
  await senden([ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '12' }), tausch({ stopp_id: '12' })]);
  assert.equal(stoppStatus(12), 'beliefert');
});

test('tausch (#734): neben Lieferschein am selben Stopp, stornierter Stopp bleibt storniert', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' }), tausch(), beleg('LS-T1-0004')]);
  assert.equal(store.belege.length, 1);
  assert.equal(stoppStatus(11), 'beliefert');
  store.stopps.find((s) => s.id === 12).status = 'storniert';
  const x = tausch({ stopp_id: '12' });
  assert.equal((await senden([x])).daten.ergebnisse[0].status, 'ok');
  assert.equal(stoppStatus(12), 'storniert');
});

test('tausch (#734): nur voll oder nur defekt geht, formale Fehler und fremde Touren werden abgelehnt', async () => {
  const pos = (p) => tausch({ positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', ...p }] });
  assert.deepEqual((await senden([pos({ voll: 1 }), pos({ voll: 0, defekt: 1 })])).daten.ergebnisse.map((r) => r.status), ['ok', 'ok']);
  const { daten } = await senden([
    tausch({ tour_id: '4' }), tausch({ tour_id: '999' }), tausch({ positionen: [] }), pos({ voll: 0, defekt: 0 }), pos({ voll: -1 }), pos({ voll: 1.5 }), pos({ voll: '2' }),
    tausch({ positionen: [{ bezeichnung: 'ohne Artikel', voll: 1 }] }), tausch({ positionen: [null] }),
    tausch({ tb_nummer: 'LS-T1-0001' }), tausch({ tb_nummer: 'TB-T9-0001' }),
  ]);
  assert.deepEqual(daten.ergebnisse.map((r) => r.code), ['fremde_tour', 'tour_unbekannt', ...Array(7).fill('ungueltig'), 'tb_ungueltig', 'ls_fremde_kennung']);
});

test('tausch (#734): nach Übergabe und Büro-Ende angenommen und markiert, unbekannter Stopp gilt für die Tour', async () => {
  await senden([ev('tour.gestartet', { tour_id: '1' })]);
  const fremderStopp = tausch({ stopp_id: '51' });
  assert.deepEqual((await senden([fremderStopp])).daten.ergebnisse, [{ id: fremderStopp.id, status: 'ok' }]);
  assert.equal(stoppStatus(51), 'offen');
  store.touren[0].geraet_id = 2;
  assert.equal((await senden([tausch()])).daten.ergebnisse[0].markierung, 'nach_uebergabe');
  assert.equal(stoppStatus(11), 'beliefert');
  Object.assign(store.touren[0], { geraet_id: 1, status: 'beendet', beendet_durch: 'buero' });
  assert.equal((await senden([tausch({ stopp_id: '12' })])).daten.ergebnisse[0].markierung, 'nach_buero_ende');
});

test('tausch (#734): Übernahme – das Handy bekommt die Tausche, der TB-Stand gilt je Gerät, am Lager fehlt er', async () => {
  const x = tausch({ tb_nummer: 'TB-T1-0007' });
  await senden([ev('tour.gestartet', { tour_id: '1' }), x]);
  assert.equal((await rufe('/heute')).daten.geraet.tbStand, 7);
  await uebernehmen(1);
  const h = (await rufe('/heute', { fahrer: 'sepp-handy' })).daten;
  assert.equal(h.geraet.tbStand, 0);
  assert.deepEqual(h.touren.find((t) => t.id === '1').gebucht.tausche, [{ id: x.id, zeit: '2026-11-13T05:00:00.000Z', stoppId: '11', kennung: 'T1', tbNummer: 'TB-T1-0007',
    positionen: [{ artikelId: '7801200', bezeichnung: 'Propan 11 kg', voll: 1, defekt: 2 }] }]);
  assert.equal('tbStand' in (await rufe('/heute', { fahrer: 'lager' })).daten.geraet, false);
});

test('tausch (#734): nach der zweiten Übergabe weiß auch das dritte Gerät, dass neben dem Tausch noch ein Beleg fehlt', async () => {
  const schon = async (fahrer) => (await rufe('/heute', { fahrer })).daten.touren.find((t) => t.id === '1').stopps.map((s) => s.schonErledigt);
  await senden([ev('tour.gestartet', { tour_id: '1' }), tausch()]);
  assert.deepEqual(await schon('sepp'), [false, false, false], 'nur getauscht');
  await uebernehmen(1);
  const vomHandy = (typ, stopp) => ev(typ, { tour_id: '1', stopp_id: stopp }, { geraet: 'HSEPP' });
  await senden([vomHandy('stopp.schon_erledigt', '11'), vomHandy('stopp.schon_erledigt', '12')], 'sepp-handy');
  store.geraete.push({ id: 5, kennung: 'T2', ls_stand: 0, bv_stand: 0 });
  angemeldet.set('sepp-t2', { ...SEPP, geraetId: 5, kennung: 'T2' });
  await uebernehmen(1, 'sepp-t2');
  assert.deepEqual(await schon('sepp-t2'), [true, true, false]);

  await senden([ev('stopp.nicht_angetroffen', { tour_id: '1', stopp_id: '12' }, { geraet: 'T2' }), beleg('LS-T1-0004')], 'sepp-t2');
  assert.deepEqual(await schon('sepp-t2'), [true, false, false], 'zurückgenommen gilt nicht mehr, fremder Beleg wurde abgelehnt');
  await senden([beleg('LS-T1-0004')]);
  assert.deepEqual(await schon('sepp-t2'), [false, false, false], 'der Beleg vom Tablet ist da');
  store.belege[0].storniertAm = new Date(uhrMs);
  assert.deepEqual(await schon('sepp-t2'), [false, false, false], 'auch nach dem Storno fehlt keiner mehr');
});

test('tausch (#734): scheitert das Lesen des TB-Stands, laden Touren und Belege trotzdem', async () => {
  store.tbFehler = true;
  const h = await rufe('/heute');
  assert.equal(h.status, 200);
  assert.equal('tbStand' in h.daten.geraet, false);
  assert.equal(h.daten.touren.length, 1);
  assert.equal((await senden([ev('tour.gestartet', { tour_id: '1' }), beleg('LS-T1-0004')])).status, 200);
});
