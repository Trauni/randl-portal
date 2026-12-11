/** Warenwirtschaft (#682, PR 2): Abgleich der Fahrer-Belege (LS, BV, Korrektur, Storno), Zähler „Beim Kunden“. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sollAusBeleg, differenz, abgleichBeleg, kontextAus, fahrzeugSchluessel } = require('../src/utils/wawiAbgleichRegeln');
const { pruefeBuchenAb, pruefeSchalter } = require('../src/utils/wawiRegeln');

const artikel = {
  7801100: { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200' },
  7801200: { id: 2, artikel_nr: '7801200', typ: 'P' },
  T036: { id: 3, artikel_nr: 'T036', typ: 'F', kaufflasche_artikel_nr: 'K1' },
  K1: { id: 4, artikel_nr: 'K1', typ: 'S' },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z' },
  VERS: { id: 6, artikel_nr: 'VERS', typ: 'D' },
  GAS: { id: 7, artikel_nr: 'GAS', typ: 'F' },        // Füllung ohne Flasche
};
const ORTE = [
  { id: 10, schluessel: 'ladebasis-3', name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00', geraet_id: 9 },
  { id: 20, schluessel: 'fz-1', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
  { id: 21, schluessel: 'fz-2', name: 'Fahrzeug 2', art: 'fahrzeug', fahrzeug: 'RO-DR 102', aktiv: 1, gezaehlt_am: null },
  { id: 30, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
  { id: 40, schluessel: 'seeon', name: 'Seeon', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
];
const kontext = kontextAus(ORTE, { standardLagerId: '40' });
const ls = (x = {}) => ({ ls_nummer: 'LS-T1-7', belegart: 'LS', geraet_id: 1, tour_id: 5, fahrzeug: 'ro-dr101', kunde_nr: '10042', erstellt_am: '2026-12-11 09:00:00', storniert_am: null, korrigiert_am: null, ...x });
const bv = (x = {}) => ({ ls_nummer: 'BV-L1-3', belegart: 'BV', geraet_id: 9, tour_id: null, fahrzeug: null, kunde_nr: null, erstellt_am: '2026-12-11 10:00:00', storniert_am: null, ...x });
const pos = (artikel_nr, geliefert, leergut = 0, korr = {}) => ({ artikel_nr, geliefert: String(geliefert), leergut: String(leergut), geliefert_korr: null, leergut_korr: null, ...korr });
const kurz = (zeilen) => zeilen.map((z) => `${z.artikelNr}@${z.lagerOrtId}${z.kundeNr ? `/${z.kundeNr}` : ''} ${z.zustand} ${z.menge}`).sort();

/** Journal im Speicher: Ist je Beleg wie die SQL-Summe im Dienst. */
const journal = () => {
  const zeilen = [];
  return {
    buche: (z) => zeilen.push(...z),
    ist: () => {
      const m = new Map();
      for (const z of zeilen) {
        const k = `${z.artikelId}|${z.lagerOrtId}|${z.zustand}|${z.kundeNr || ''}`;
        const r = m.get(k) || { artikel_id: z.artikelId, artikel_nr: z.artikelNr, lager_ort_id: z.lagerOrtId, zustand: z.zustand, kunde_nr: z.kundeNr, menge: 0 };
        r.menge += z.menge;
        m.set(k, r);
      }
      return [...m.values()];
    },
  };
};

test('Fahrzeugtext wird ohne Leerzeichen und Bindestriche verglichen', () => {
  assert.equal(fahrzeugSchluessel('RO-DR 101'), fahrzeugSchluessel('ro dr101'));
  assert.equal(kontext.fahrzeugOrte.get('RODR101').id, 20);
  assert.equal(kontext.geraetOrte.get(9).id, 10);
  assert.equal(kontext.standardOrt.id, 40);
  assert.equal(kontext.kundenOrt.id, 30);
});

test('LS: voll minus am Fahrzeug, Leergut plus am Fahrzeug (Pfandartikel), beim Kunden geliefert minus Leergut', () => {
  const s = sollAusBeleg(ls(), [pos('7801100', 3, 2), pos('Z1', 1), pos('VERS', 1), pos(null, 1)], artikel, kontext);
  assert.equal(s.grund, null);
  assert.deepEqual(kurz(s.zeilen), [
    '7801100@20 voll -3',
    '7801200@20 leer 2',
    '7801200@30/10042 leer 1',
    'Z1@20 stueck -1',
  ]);
});

test('LS mit Kaufflasche: Leergut an der Füllung selbst, auch beim Kunden; Füllung ohne Flasche nicht beim Kunden', () => {
  const s = sollAusBeleg(ls(), [pos('T036', 2, 2), pos('GAS', 1, 0)], artikel, kontext);
  assert.deepEqual(kurz(s.zeilen), ['GAS@20 voll -1', 'T036@20 leer 2', 'T036@20 voll -2']);
});

test('LS: Pfandartikel als eigene Position zählt als Flasche, auch beim Kunden', () => {
  const s = sollAusBeleg(ls(), [pos('7801200', 1, 0)], artikel, kontext);
  assert.deepEqual(kurz(s.zeilen), ['7801200@20 leer -1', '7801200@30/10042 leer 1']);
});

test('BV: am Lagerort des Lager-Tablets, sonst Standard-Lager, nie beim Kunden', () => {
  assert.deepEqual(kurz(sollAusBeleg(bv(), [pos('7801100', 2, 2)], artikel, kontext).zeilen), ['7801100@10 voll -2', '7801200@10 leer 2']);
  assert.deepEqual(kurz(sollAusBeleg(bv({ geraet_id: 99 }), [pos('Z1', 4)], artikel, kontext).zeilen), ['Z1@40 stueck -4']);
  const ohne = kontextAus(ORTE.filter((o) => o.id !== 10));
  assert.match(sollAusBeleg(bv(), [pos('Z1', 1)], artikel, ohne).grund, /Lager-Tablet/);
});

test('fehlende Zuordnung: Beleg wird übersprungen, mit Grund', () => {
  assert.match(sollAusBeleg(ls({ tour_id: null }), [pos('Z1', 1)], artikel, kontext).grund, /ohne Tour/);
  assert.match(sollAusBeleg(ls({ fahrzeug: ' ' }), [pos('Z1', 1)], artikel, kontext).grund, /Tour ohne Fahrzeug/);
  assert.match(sollAusBeleg(ls({ fahrzeug: 'RO-XX 9' }), [pos('Z1', 1)], artikel, kontext).grund, /keinem Lagerort/);
  assert.match(sollAusBeleg(ls({ fahrzeug: 'RO-DR 102' }), [pos('Z1', 1)], artikel, kontext).grund, /noch nicht gezählt/);
  const r = abgleichBeleg({ beleg: ls({ fahrzeug: 'RO-XX 9' }), positionen: [pos('Z1', 1)], artikel, kontext, ist: [] });
  assert.equal(r.stand, 'uebersprungen');
  assert.deepEqual(r.zeilen, []);
});

test('Artikel nicht im Stamm: Rest wird gebucht, Beleg bleibt „teilweise“ und wird später erneut geprüft', () => {
  const r = abgleichBeleg({ beleg: ls(), positionen: [pos('Z1', 1), pos('NEU1', 2)], artikel, kontext, ist: [] });
  assert.equal(r.stand, 'teilweise');
  assert.match(r.grund, /NEU1 nicht im Stamm/);
  assert.deepEqual(kurz(r.zeilen), ['Z1@20 stueck -1']);
});

test('erster Lauf bucht, zweiter Lauf bucht nichts', () => {
  const j = journal();
  const eingabe = { beleg: ls(), positionen: [pos('7801100', 3, 2), pos('Z1', 1)], artikel, kontext };
  const erst = abgleichBeleg({ ...eingabe, ist: j.ist() });
  assert.equal(erst.art, 'abgang');
  assert.equal(erst.wirksamAm, '2026-12-11 09:00:00');
  assert.equal(erst.zeilen.length, 4);
  j.buche(erst.zeilen);
  const zweit = abgleichBeleg({ ...eingabe, ist: j.ist() });
  assert.deepEqual(zweit.zeilen, []);
  assert.equal(zweit.stand, 'gebucht');
});

test('Büro-Korrektur (#669): nur die Differenz, als Korrektur zur Zeit der Korrektur', () => {
  const j = journal();
  const b = ls();
  j.buche(abgleichBeleg({ beleg: b, positionen: [pos('7801100', 3, 2)], artikel, kontext, ist: [] }).zeilen);
  const korr = abgleichBeleg({ beleg: ls({ korrigiert_am: '2026-12-12 11:00:00' }), positionen: [pos('7801100', 3, 2, { geliefert_korr: '2', leergut_korr: '2' })], artikel, kontext, ist: j.ist() });
  assert.equal(korr.art, 'korrektur');
  assert.equal(korr.wirksamAm, '2026-12-12 11:00:00');
  assert.deepEqual(kurz(korr.zeilen), ['7801100@20 voll 1', '7801200@30/10042 leer -1']);
  j.buche(korr.zeilen);
  assert.deepEqual(abgleichBeleg({ beleg: ls({ korrigiert_am: '2026-12-12 11:00:00' }), positionen: [pos('7801100', 3, 2, { geliefert_korr: '2', leergut_korr: '2' })], artikel, kontext, ist: j.ist() }).zeilen, []);
});

test('Storno: alles wird zurückgebucht, danach Summe null; Storno ohne vorherige Buchung bucht nichts', () => {
  const j = journal();
  j.buche(abgleichBeleg({ beleg: bv(), positionen: [pos('7801100', 2, 2), pos('Z1', 1)], artikel, kontext, ist: [] }).zeilen);
  const storno = abgleichBeleg({ beleg: bv({ storniert_am: '2026-12-11 10:30:00' }), positionen: [pos('7801100', 2, 2), pos('Z1', 1)], artikel, kontext, ist: j.ist() });
  assert.equal(storno.art, 'korrektur');
  assert.equal(storno.wirksamAm, '2026-12-11 10:30:00');
  assert.deepEqual(kurz(storno.zeilen), ['7801100@10 voll 2', '7801200@10 leer -2', 'Z1@10 stueck 1']);
  j.buche(storno.zeilen);
  assert.ok(j.ist().every((r) => r.menge === 0));
  // Storno braucht keine Zuordnung und bucht ohne Ist nichts
  const frisch = abgleichBeleg({ beleg: ls({ storniert_am: '2026-12-11 09:05:00', fahrzeug: 'unbekannt' }), positionen: [pos('Z1', 1)], artikel, kontext, ist: [] });
  assert.equal(frisch.stand, 'gebucht');
  assert.deepEqual(frisch.zeilen, []);
});

test('Beleg vor der Zählung des Orts: dort nichts buchen, beim Kunden schon', () => {
  const r = abgleichBeleg({ beleg: ls({ erstellt_am: '2026-11-30 15:00:00' }), positionen: [pos('7801100', 3, 2)], artikel, kontext, ist: [] });
  assert.deepEqual(kurz(r.zeilen), ['7801200@30/10042 leer 1']);
  assert.match(r.grund, /vor der Zählung von Fahrzeug 1/);
  assert.equal(r.stand, 'gebucht');
});

test('differenz: Ist ohne Soll wird ausgebucht, gleiche Werte fallen weg', () => {
  const soll = [{ artikelId: 1, artikelNr: 'A', lagerOrtId: 1, zustand: 'voll', kundeNr: null, menge: -3 }];
  const ist = [
    { artikel_id: 1, artikel_nr: 'A', lager_ort_id: 1, zustand: 'voll', kunde_nr: null, menge: '-3.00' },
    { artikel_id: 2, artikel_nr: 'B', lager_ort_id: 1, zustand: 'leer', kunde_nr: null, menge: '2.00' },
  ];
  assert.deepEqual(differenz(soll, ist), [{ artikelId: 2, artikelNr: 'B', lagerOrtId: 1, zustand: 'leer', kundeNr: null, menge: -2 }]);
});

test('Schalter buchen_ab: Zeitpunkt prüfen', () => {
  assert.equal(pruefeBuchenAb('2026-12-15 07:30'), '2026-12-15 07:30:00');
  assert.equal(pruefeBuchenAb('2026-12-15T07:30'), '2026-12-15 07:30:00');
  assert.equal(pruefeBuchenAb(''), '');
  assert.equal(pruefeBuchenAb('2026-02-30 07:30'), null);
  assert.equal(pruefeBuchenAb('15.12.2026'), null);
  assert.equal(pruefeSchalter('buchen_auto', '1'), '1');
  assert.throws(() => pruefeSchalter('buchen_ab', 'morgen'), /JJJJ-MM-TT HH:MM/);
});
