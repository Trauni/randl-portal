/** Warenwirtschaft (#682, PR 4): Reservierungen. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/utils/wawiReservierRegeln');
const { ladebasisOrte } = require('../src/utils/wawiTourRegeln');

const artikel = {
  7801100: { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200' },
  7801200: { id: 2, artikel_nr: '7801200', typ: 'P' },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z' },
  VERS: { id: 6, artikel_nr: 'VERS', typ: 'D' },
};
const ORTE = [
  { id: 10, name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
  { id: 12, name: 'Rimsting Tyczka', art: 'lieferant', ladebasis_id: 1, aktiv: 1, gezaehlt_am: null },
  { id: 40, name: 'Seeon', art: 'lager', ladebasis_id: 4, aktiv: 1, gezaehlt_am: null },
];
const kontext = { orte: new Map(ORTE.map((o) => [o.id, o])), ladebasisOrte: ladebasisOrte(ORTE), standardLagerId: '10' };
const bestellung = (id, items, x = {}) => ({ id, status: 'open', done: false, created_at: '2026-12-11T08:30:00Z', customer_name: 'Gasthof Post', lexware_customer_number: '10042', items, ...x });
const pos = (product_id, quantity) => ({ product_id, quantity });
const kurz = (zeilen) => zeilen.map((z) => `${z.quelle}:${z.quelleRef} ${z.artikelNr}@${z.lagerOrtId} ${z.menge} ${z.faelligAm}`).sort();

test('Shop: offene Bestellungen am Standard-Lager, je Artikel summiert; RG-Präfix; Dienstleistung, storniert, ausgeliefert, belegt fallen weg', () => {
  const s = R.sollReservierungen({
    bestellungen: [
      bestellung('b1', [pos('RG-7801100', 2), pos('7801100', 1), pos('VERS', 1), pos('Z1', 3)]),
      bestellung('b2', [pos('7801100', 5)], { status: 'cancelled' }),
      bestellung('b3', [pos('7801100', 5)]),
      bestellung('b4', [pos('7801100', 5)]),
      bestellung('b5', [pos('NEU', 1)]),
    ],
    belegt: new Set(['b4']), stopps: [], artikel, kontext, vermerke: new Map([['b3', { vermerk: 'ausgeliefert' }]]),
  });
  assert.deepEqual(kurz(s.zeilen), ['shop:b1 7801100@10 3 2026-12-11', 'shop:b1 Z1@10 3 2026-12-11']);
  assert.equal(s.zeilen[0].kundeNr, '10042');
  assert.deepEqual(s.hinweise, ['Artikel NEU nicht im Stamm']);
});

test('Tour ersetzt Shop: Stopp aus Bestellung reserviert an der Ladebasis, die Bestellung nicht mehr', () => {
  const s = R.sollReservierungen({
    bestellungen: [bestellung('b4', [pos('7801100', 5)])],
    belegt: new Set(['b4']),
    stopps: [
      { id: 71, tour_id: 7, tour_datum: '2026-12-14', ladebasis_id: 3, bestell_id: 'b4', kunde_nr: '10042', status: 'offen', positionen: [{ artikel_nr: '7801100', soll_menge: '5.00' }] },
      { id: 72, tour_id: 7, tour_datum: '2026-12-14', ladebasis_id: 3, status: 'storniert', positionen: [{ artikel_nr: '7801100', soll_menge: '9.00' }] },
      { id: 81, tour_id: 8, tour_datum: '2026-12-15', ladebasis_id: 9, status: 'offen', positionen: [{ artikel_nr: '7801200', soll_menge: '2.00' }] },
    ],
    artikel, kontext,
  });
  assert.deepEqual(kurz(s.zeilen), ['tour:71 7801100@10 5 2026-12-14', 'tour:81 7801200@10 2 2026-12-15']);
  assert.equal(s.zeilen.find((z) => z.quelleRef === '71').bestellId, 'b4');
});

test('ohne Standard-Lager keine Shop-Reservierung, mit Hinweis; Shop nicht erreichbar: shopBekannt = false', () => {
  const ohne = { ...kontext, standardLagerId: '' };
  const s = R.sollReservierungen({ bestellungen: [bestellung('b1', [pos('7801100', 1)])], belegt: new Set(), stopps: [], artikel, kontext: ohne });
  assert.deepEqual(s.zeilen, []);
  assert.match(s.hinweise[0], /Standard-Lager fehlt/);
  assert.equal(R.sollReservierungen({ bestellungen: null, belegt: new Set(), stopps: [], artikel, kontext }).shopBekannt, false);
});

test('Abgleich: neu, geändert, unverändert; beenden nach Grund; Shop unbekannt beendet nichts', () => {
  const soll = R.sollReservierungen({ bestellungen: [bestellung('b1', [pos('7801100', 3)]), bestellung('b9', [pos('7801100', 1)])], belegt: new Set(['b4']), stopps: [], artikel, kontext });
  const alt = [
    { id: 1, quelle: 'shop', quelle_ref: 'b1', artikel_id: 1, lager_ort_id: 10, menge: '2.00', faellig_am: '2026-12-11', status: 'offen' },   // Menge geändert
    { id: 2, quelle: 'shop', quelle_ref: 'b9', artikel_id: 1, lager_ort_id: 10, menge: '1.00', faellig_am: '2026-12-11', status: 'offen' },   // gleich
    { id: 3, quelle: 'shop', quelle_ref: 'b4', artikel_id: 1, lager_ort_id: 10, menge: '5.00', faellig_am: '2026-12-10', status: 'offen' },   // jetzt in Tour
    { id: 4, quelle: 'shop', quelle_ref: 'b5', artikel_id: 1, lager_ort_id: 10, menge: '1.00', faellig_am: '2026-12-10', status: 'offen' },   // storniert
    { id: 5, quelle: 'shop', quelle_ref: 'b6', artikel_id: 1, lager_ort_id: 10, menge: '1.00', faellig_am: '2026-12-10', status: 'offen' },   // weg
    { id: 6, quelle: 'shop', quelle_ref: 'b1', artikel_id: 5, lager_ort_id: 10, menge: '1.00', faellig_am: '2026-12-11', status: 'offen' },   // Artikel entfernt
    { id: 7, quelle: 'tour', quelle_ref: '71', artikel_id: 1, lager_ort_id: 10, menge: '5.00', faellig_am: '2026-12-14', status: 'offen' },   // Tour unterwegs
    { id: 8, quelle: 'tour', quelle_ref: '72', artikel_id: 1, lager_ort_id: 10, menge: '5.00', faellig_am: '2026-12-14', status: 'offen' },   // Tour storniert
    { id: 9, quelle: 'tour', quelle_ref: '73', artikel_id: 1, lager_ort_id: 10, menge: '5.00', faellig_am: '2026-12-14', status: 'offen' },   // Stopp gelöscht
  ];
  const info = {
    bestellungen: new Map([['b5', { id: 'b5', status: 'cancelled' }]]),
    belegt: new Set(['b4']),
    stopps: new Map([['71', { status: 'beliefert', tour_status: 'unterwegs' }], ['72', { status: 'storniert', tour_status: 'storniert' }]]),
  };
  const p = R.abgleichReservierungen(alt, soll, info);
  assert.deepEqual(p.schreiben.map((z) => `${z.quelleRef}:${z.menge}`), ['b1:3']);
  assert.deepEqual(p.beenden.map((e) => `${e.id} ${e.status} ${e.grund}`), [
    '3 aufgehoben in einer Tour, dort reserviert',
    '4 aufgehoben Bestellung storniert',
    '5 erfuellt Bestellung nicht mehr offen',
    '6 aufgehoben Artikel nicht mehr in der Bestellung',
    '7 erfuellt Tour geladen',
    '8 aufgehoben Stopp storniert',
    '9 aufgehoben Stopp entfernt',
  ]);
  // Shop nicht erreichbar: Shop-Zeilen bleiben, Tour-Zeilen werden weiter beendet
  const ohneShop = R.abgleichReservierungen(alt, R.sollReservierungen({ bestellungen: null, belegt: new Set(), stopps: [], artikel, kontext }), info);
  assert.deepEqual(ohneShop.beenden.map((e) => e.id), [7, 8, 9]);
});

test('Abgleich: beendete Reservierung kommt wieder (Tour storniert, Bestellung wieder offen)', () => {
  const soll = R.sollReservierungen({ bestellungen: [bestellung('b4', [pos('7801100', 5)])], belegt: new Set(), stopps: [], artikel, kontext });
  const alt = [{ id: 3, quelle: 'shop', quelle_ref: 'b4', artikel_id: 1, lager_ort_id: 10, menge: '5.00', faellig_am: '2026-12-11', status: 'aufgehoben' }];
  assert.equal(R.abgleichReservierungen(alt, soll, { bestellungen: new Map(), belegt: new Set(), stopps: new Map() }).schreiben.length, 1);
});

test('zweiter Abgleich mit gleichem Stand schreibt nichts', () => {
  const soll = R.sollReservierungen({ bestellungen: [bestellung('b1', [pos('7801100', 3)])], belegt: new Set(), stopps: [], artikel, kontext });
  const alt = soll.zeilen.map((z, i) => ({ id: i + 1, quelle: z.quelle, quelle_ref: z.quelleRef, artikel_id: z.artikelId, lager_ort_id: z.lagerOrtId, menge: String(z.menge), faellig_am: new Date(2026, 11, 11), status: 'offen' }));
  const p = R.abgleichReservierungen(alt, soll, { bestellungen: new Map(), belegt: new Set(), stopps: new Map() });
  assert.deepEqual(p, { schreiben: [], beenden: [] });
});

test('Verfall: von Hand, 3 Tage nach Fälligkeit', () => {
  const offene = [
    { id: 1, quelle: 'hand', status: 'offen', faellig_am: '2026-12-07' },
    { id: 2, quelle: 'hand', status: 'offen', faellig_am: '2026-12-08' },
    { id: 3, quelle: 'shop', status: 'offen', faellig_am: '2026-11-01' },
  ];
  assert.deepEqual(R.verfallene(offene, new Date(2026, 11, 11, 9)), [1]);
});

test('Deckung nach Fälligkeit; Pfandartikel gegen Leergut; Ort ohne Bestand oder ungezählt nicht beurteilbar', () => {
  const offene = [
    { id: 1, artikel_id: 1, lager_ort_id: 10, menge: '4', faellig_am: '2026-12-12' },
    { id: 2, artikel_id: 1, lager_ort_id: 10, menge: '3', faellig_am: '2026-12-11' },
    { id: 3, artikel_id: 2, lager_ort_id: 10, menge: '2', faellig_am: '2026-12-11' },
    { id: 4, artikel_id: 1, lager_ort_id: 12, menge: '9', faellig_am: '2026-12-11' },
    { id: 5, artikel_id: 1, lager_ort_id: 40, menge: '1', faellig_am: '2026-12-11' },
  ];
  const bestand = new Map([['10|1', { voll: 5, leer: 7, stueck: 0 }], ['10|2', { voll: 0, leer: 2, stueck: 0 }]]);
  const d = R.deckung(offene, bestand, new Map([[1, { typ: 'F' }], [2, { typ: 'P' }]]), kontext.orte);
  assert.deepEqual(d.get(2), { gedeckt: true, verfuegbar: 5, grund: null });
  assert.deepEqual(d.get(1), { gedeckt: false, verfuegbar: 2, grund: null });
  assert.deepEqual(d.get(3), { gedeckt: true, verfuegbar: 2, grund: null });
  assert.equal(d.get(4).gedeckt, null);
  assert.equal(d.get(5).grund, 'nicht gezählt');
});

test('Von Hand: Eingabe prüfen', () => {
  const e = R.pruefeHandReservierung({ artikel_nr: ' 7801100 ', menge: '2,5', lager_ort_id: '10', faellig_am: '2026-12-20', kunde_name: 'Fest Prien' });
  assert.deepEqual(e, { artikelNr: '7801100', menge: 2.5, lagerOrtId: 10, faelligAm: '2026-12-20', kundeNr: null, kundeName: 'Fest Prien', notiz: null });
  assert.equal(R.pruefeHandReservierung({ artikel_nr: 'A', menge: 1, lager_ort_id: 1 }, new Date(2026, 11, 11)).faelligAm, '2026-12-11');
  assert.throws(() => R.pruefeHandReservierung({ artikel_nr: 'A', menge: 0, lager_ort_id: 1 }), /größer als 0/);
  assert.throws(() => R.pruefeHandReservierung({ artikel_nr: 'A', menge: 1, lager_ort_id: 1, faellig_am: '2026-02-30' }), /JJJJ-MM-TT/);
  assert.throws(() => R.pruefeHandReservierung({ artikel_nr: 'A', menge: 1 }), /Lagerort/);
});

test('Stichtag (#682): Bestellungen vor „Bestellungen ab“ werden nicht reserviert', () => {
  const abMs = Date.parse('2026-12-15T00:00:00+01:00');
  const s = R.sollReservierungen({
    bestellungen: [bestellung('alt', [pos('7801100', 2)], { created_at: '2026-12-14T20:00:00Z' }), bestellung('neu', [pos('7801100', 1)], { created_at: '2026-12-15T07:00:00Z' })],
    belegt: new Set(), stopps: [], artikel, kontext, abMs,
  });
  assert.deepEqual(s.zeilen.map((z) => z.quelleRef), ['neu']);
});

test('#732: Disposition und Reservierung halten dieselben Bestellungen für offen, egal was done und ser_status sagen', () => {
  const plan = require('../src/services/fahrerPlanung');
  const abMs = Date.parse('2026-12-15T00:00:00+01:00');
  const bestellungen = [];
  for (const status of ['open', 'cancelled']) {
    for (const done of [false, true]) {
      for (const ser_status of [null, 'pending', 'ok', 'err']) {
        for (const tag of ['2026-12-14', '2026-12-16']) {
          for (const lage of ['frei', 'tour', 'ausgeliefert', 'offen']) {
            bestellungen.push(bestellung([status, done, ser_status, tag, lage].join('|'), [pos('7801100', 1)], { status, done, ser_status, created_at: `${tag}T08:00:00Z` }));
          }
        }
      }
    }
  }
  const mit = (lage) => bestellungen.map((b) => b.id).filter((id) => id.endsWith(`|${lage}`));
  const belegt = new Set(mit('tour'));
  const vermerke = new Map([...mit('ausgeliefert').map((id) => [id, { vermerk: 'ausgeliefert' }]), ...mit('offen').map((id) => [id, { vermerk: 'offen' }])]);
  const touren = new Map([...belegt].map((id) => [id, { id: 1, bezeichnung: 'T', datum: '2026-12-17' }]));

  const reserviert = R.sollReservierungen({ bestellungen, belegt, stopps: [], artikel, kontext, abMs, vermerke }).zeilen.map((z) => z.quelleRef).sort();
  const dispo = bestellungen.filter((b) => plan.dispoStatus(b, touren, { abMs, vermerke })?.status === 'offen').map((b) => b.id).sort();
  const erwartet = bestellungen.map((b) => b.id).filter((id) => /^open\|.*\|(2026-12-16\|frei|2026-12-1[46]\|offen)$/.test(id)).sort();
  assert.equal(erwartet.length, 24);
  assert.deepEqual(reserviert, erwartet);
  assert.deepEqual(dispo, erwartet);
});
