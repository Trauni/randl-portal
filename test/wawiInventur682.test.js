/** Warenwirtschaft (#682, PR 7): Regeln der Inventur ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../src/utils/wawiInventurRegeln');
const widmann = require('../src/utils/widmannNachliefern');
const { pruefeOrt } = require('../src/utils/wawiRegeln');

test('nachliefern rechnet wie die Widmann-Seite', () => {
  for (const [m, g, r] of [[12, 8, 2], [5, 9, 0], [0, 0, 0], [10, 3, 5], [4, 4, 4]]) {
    assert.equal(I.nachliefern(m, g, r), widmann.nachliefern(m, g, r), `${m}/${g}/${r}`);
  }
  assert.equal(I.nachliefern(null, 3, 0), null);
  assert.equal(I.nachliefern(2.5, 1, 0), 1.5);
});

test('überfällig: nur gezählte, aktive Orte mit Rhythmus, am längsten überfällige zuerst', () => {
  const jetzt = new Date(2026, 11, 16, 12, 0);
  const tageVor = (n) => new Date(jetzt.getTime() - n * 86400000);
  const orte = [
    { id: 1, name: 'Widmann', art: 'aussenlager', aktiv: 1, gezaehlt_am: tageVor(9), inventur_tage: 7 },
    { id: 2, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: tageVor(40), inventur_tage: 30 },
    { id: 3, name: 'Seeon', art: 'lager', aktiv: 1, gezaehlt_am: tageVor(3), inventur_tage: 7 },
    { id: 4, name: 'Obing', art: 'lager', aktiv: 1, gezaehlt_am: null, inventur_tage: 7 },
    { id: 5, name: 'Alt', art: 'lager', aktiv: 0, gezaehlt_am: tageVor(90), inventur_tage: 7 },
    { id: 6, name: 'Ohne', art: 'lager', aktiv: 1, gezaehlt_am: tageVor(90), inventur_tage: null },
    { id: 7, name: 'Füllen', art: 'zaehler', aktiv: 1, gezaehlt_am: tageVor(90), inventur_tage: 7 },
  ];
  assert.deepEqual(I.ueberfaellig(orte, jetzt).map((o) => [o.id, o.seitTagen]), [[2, 40], [1, 9]]);
});

test('Zeilen der Inventur: Mindest und reserviert nur im Basis-Zustand, Grund nur bei Differenz', () => {
  const artikel = { 7801100: { id: 1, typ: 'F' }, 7801200: { id: 2, typ: 'P' } };
  const gezaehlt = [
    { artikelNr: '7801100', zustand: 'voll', soll: 10, ist: 8, differenz: -2 },
    { artikelNr: '7801200', zustand: 'leer', soll: 4, ist: 4, differenz: 0 },
  ];
  const z = I.inventurZeilenKopf(gezaehlt, [{ artikelNr: '7801100', reserviert: '2', grund: 'kaputt' }, { artikelNr: '7801200', grund: 'egal' }], artikel, new Map([[1, { mindest: 12 }], [2, { mindest: 3 }]]));
  assert.deepEqual(z.map((x) => [x.artikelNr, x.reserviert, x.mindest, x.grund]), [['7801100', 2, 12, 'kaputt'], ['7801200', null, 3, null]]);
  assert.throws(() => I.inventurZeilenKopf(gezaehlt, [{ artikelNr: '7801100', grund: 'x'.repeat(201) }], artikel), /Grund/);
});

test('Widmann-Zuordnung: Lexware-Nummer, sonst eindeutiger Name, sonst offen', () => {
  const artikel = [
    { artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', typ: 'F' },
    { artikel_nr: '7803300', bezeichnung: 'Propan 33 kg', typ: 'F' },
    { artikel_nr: 'A1', bezeichnung: 'Doppelt', typ: 'F' },
    { artikel_nr: 'A2', bezeichnung: 'doppelt', typ: 'F' },
  ];
  const z = I.widmannZuordnung([
    { id: 1, name: 'irgendwas', lexware_article_number: '7801100' },
    { id: 2, name: 'Propan 33kg' },
    { id: 3, name: 'Doppelt' },
    { id: 4, name: 'Helium', lexware_article_number: '9999' },
  ], artikel);
  assert.deepEqual(z.map((x) => [x.item.id, x.artikelNr, x.wie]), [[1, '7801100', 'nummer'], [2, '7803300', 'name'], [3, null, null], [4, null, null]]);
});

test('Markdown zum Bestellen: Summe nachliefern, nur Zeilen mit Mindest', () => {
  const md = I.inventurMarkdown({ ort_name: 'Widmann', wirksam_am: new Date(2026, 11, 16, 10, 0), gezaehlt_von: 'Sepp', notiz: 'ok' }, [
    { artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', zustand: 'voll', mindest: 12, gezaehlt: 8, reserviert: 2 },
    { artikel_nr: '7803300', bezeichnung: 'Propan 33 kg', zustand: 'voll', mindest: 4, gezaehlt: 6, reserviert: null },
    { artikel_nr: '7801200', bezeichnung: 'Pfand', zustand: 'leer', mindest: null, gezaehlt: 3, reserviert: null },
  ]);
  assert.match(md, /^# Inventur Widmann/);
  assert.match(md, /Gezählt von: Sepp/);
  assert.match(md, /Nachliefern gesamt: 6 in 1 Positionen/);
  assert.match(md, /\| 7801100 \| Propan 11 kg \| 12 \| 8 \| 2 \| 6 \|/);
  assert.ok(!md.includes('7801200'));
  assert.match(md, /Notiz: ok/);
});

test('Lagerort: Rhythmus der Inventur 1 bis 366 Tage oder leer', () => {
  assert.equal(pruefeOrt({ inventur_tage: '7' }, { neu: false }).inventur_tage, 7);
  assert.equal(pruefeOrt({ inventur_tage: '' }, { neu: false }).inventur_tage, null);
  assert.throws(() => pruefeOrt({ inventur_tage: '0' }, { neu: false }), /Inventur/);
  assert.throws(() => pruefeOrt({ inventur_tage: '2,5' }, { neu: false }), /Inventur/);
});
