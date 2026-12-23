/** #727: Fahrzeug der Tour – Warnungen beim Nachtragen, Nachbuchen durch den Abgleich, SQL-Bedingungen. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { nachtragWarnungen } = require('../src/utils/tourFahrzeug');
const { abgleichTour, ladebasisOrte } = require('../src/utils/wawiTourRegeln');
const { kontextAus } = require('../src/utils/wawiAbgleichRegeln');

const VOR = '2026-12-01 08:00:00'; const START = '2026-12-11 07:00:00'; const NACH = '2026-12-11 12:00:00';
const ortListe = ({ basis = VOR, fahrzeug = VOR, art = 'lager' } = {}) => [
  { id: 10, name: 'Hemhof', art, ladebasis_id: 3, aktiv: 1, gezaehlt_am: basis },
  { id: 20, name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: fahrzeug },
];
const tour = (x = {}) => ({ id: 5, datum: '2026-12-11', status: 'unterwegs', fahrzeug: null, ladebasis_id: 3, gestartet_am: START, ...x });
const warnungen = (orte, t = tour()) => nachtragWarnungen(t, 'RO-DR 101', orte);

const artikel = { 7801100: { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200' }, 7801200: { id: 2, artikel_nr: '7801200', typ: 'P' } };
const stopps = [{ status: 'offen', positionen: [{ artikel_nr: '7801100', soll_menge: '4' }] }];
const abgleich = (orte, t) => abgleichTour({ tour: t, stopps, zuladungen: [], belege: [] }, artikel, { ...kontextAus(orte), ladebasisOrte: ladebasisOrte(orte) }, []);

test('Warnung nur, wenn die Ladebasis nach dem Tourstart gezählt wurde', () => {
  assert.deepEqual(warnungen(ortListe()), []);
  assert.match(warnungen(ortListe({ basis: NACH }))[0], /Hemhof .*doppelt abgezogen/);
  assert.deepEqual(warnungen(ortListe({ basis: START })), [], 'Zählung genau zum Start');
  assert.deepEqual(warnungen(ortListe({ basis: NACH, art: 'lieferant' })), [], 'Lieferant hat keinen Bestand');
  assert.match(warnungen(ortListe({ basis: NACH }), tour({ gestartet_am: null }))[0], /doppelt/, 'ohne Startzeit zählt das Tourdatum');
});

test('Warnung: Fahrzeug nach dem Start gezählt oder keine Ladebasis, dann bucht der Abgleich keine Ladung', () => {
  const orte = ortListe({ basis: NACH, fahrzeug: NACH });
  const w = warnungen(orte);
  assert.equal(w.length, 1);
  assert.match(w[0], /Fahrzeug 1 .*nicht nach/);
  assert.doesNotMatch(w[0], /doppelt/);
  assert.deepEqual(abgleich(orte, tour({ fahrzeug: 'RO-DR 101' })).zeilen, [], 'die Warnung stimmt mit dem Abgleich überein');
  assert.match(warnungen(ortListe(), tour({ ladebasis_id: null }))[0], /Tour ohne Ladebasis/);
});

test('Warnung nennt, was den Abgleich hindert: nicht gezählt, deaktiviert, doppeltes Kennzeichen', () => {
  const pruefe = (orte, muster) => {
    assert.match(warnungen(orte)[0], muster);
    assert.equal(abgleich(orte, tour({ fahrzeug: 'RO-DR 101' })).stand, 'uebersprungen', 'der Abgleich bucht wirklich nicht');
  };
  pruefe(ortListe({ fahrzeug: null }), /Fahrzeug 1 ist noch nicht gezählt/);
  pruefe(ortListe({ basis: null }), /Hemhof ist noch nicht gezählt/);
  pruefe([...ortListe(), { id: 21, name: 'Fahrzeug alt', art: 'fahrzeug', fahrzeug: 'RO DR 101', aktiv: 0, gezaehlt_am: VOR }], /Fahrzeug alt ist deaktiviert/);
  assert.equal(warnungen(ortListe({ fahrzeug: null, basis: NACH })).length, 2, 'beide Hinweise, die Zählung der Ladebasis immer');
});

test('nach dem Nachtragen bucht der Abgleich die Ladung, vorher überspringt er die Tour', () => {
  for (const basis of [VOR, NACH]) {
    const orte = ortListe({ basis });
    assert.equal(abgleich(orte, tour()).stand, 'uebersprungen');
    const r = abgleich(orte, tour({ fahrzeug: 'RO-DR 101' }));
    assert.equal(r.stand, 'gebucht');
    assert.deepEqual(r.zeilen.map((z) => [z.lagerOrtId, z.menge]).sort(), [[10, -4], [20, 4]]);
  }
});

test('Datenzugriff: Nachtrag und Protokoll in einer Transaktion, Bedingungen stehen im UPDATE', async () => {
  let betroffen = 1; let ablauf = [];
  const conn = {
    beginTransaction: async () => ablauf.push('begin'), commit: async () => ablauf.push('commit'), rollback: async () => ablauf.push('rollback'), release: () => {},
    execute: async (sql, werte) => { ablauf.push({ sql: sql.replace(/\s+/g, ' '), werte }); return [{ affectedRows: betroffen }]; },
  };
  const db = path.join(__dirname, '..', 'src', 'db.js');
  require.cache[db] = { id: db, filename: db, loaded: true, exports: { getPool: () => ({ getConnection: async () => conn, execute: conn.execute }) } };
  const store = require('../src/services/fahrerTourPlanung');
  const jetzt = new Date('2026-12-11T12:00:00Z');

  assert.equal(await store.trageFahrzeugNach({ tourId: 5, fahrzeug: 'RO-DR 101', jetzt, von: 'Büro', grund: 'RO-DR 101' }), true);
  assert.match(ablauf[1].sql, /status IN \('unterwegs', 'beendet'\) AND \(fahrzeug IS NULL OR TRIM\(fahrzeug\) = ''\)/);
  assert.match(ablauf[2].sql, /INSERT INTO fahrer_tour_protokoll/);
  assert.deepEqual(ablauf[2].werte, [5, 'fahrzeug_nachgetragen', 'Büro', jetzt, 'RO-DR 101']);
  assert.equal(ablauf[3], 'commit');

  betroffen = 0; ablauf = [];
  assert.equal(await store.trageFahrzeugNach({ tourId: 5, fahrzeug: 'RO-DR 101', jetzt }), false);
  assert.deepEqual([ablauf.length, ablauf[2]], [3, 'rollback'], 'kein Protokoll ohne Änderung');

  ablauf = [];
  await store.setzeStatus(5, 'freigeben', ['entwurf'], 'freigegeben', jetzt);
  assert.match(ablauf[1].sql, /TRIM\(COALESCE\(fahrzeug, ''\)\) <> '' AND ladebasis_id IS NOT NULL/);
  ablauf = [];
  await store.setzeStatus(5, 'zurueck', ['freigegeben'], 'entwurf', jetzt);
  assert.doesNotMatch(ablauf[1].sql, /ladebasis_id/);

  ablauf = [];
  await require('../src/services/fahrerLadebasen').setzeFuerTour(5, null);
  assert.match(ablauf[0].sql, /\(\? IS NOT NULL OR status = 'entwurf'\)/);
  assert.deepEqual(ablauf[0].werte, [null, 5, null]);
});
