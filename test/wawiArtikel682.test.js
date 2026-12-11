/** Warenwirtschaft (#682, PR 8): eigener Einkaufspreis, Einstand, Flaschenkonto – ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/utils/wawiArtikelRegeln');

test('eigener Preis: jüngstes „gültig ab“ bis zum Tag, bei gleichem Tag die neueste Zeile', () => {
  const p = [
    { id: 1, gueltig_ab: '2026-01-01', preis_cent: 100 },
    { id: 2, gueltig_ab: '2026-12-01', preis_cent: 200 },
    { id: 3, gueltig_ab: '2026-12-01', preis_cent: 210 },
    { id: 4, gueltig_ab: '2027-01-01', preis_cent: 300 },
  ];
  assert.equal(A.eigenerPreisAm(p, '2026-12-11').preis_cent, 210);
  assert.equal(A.eigenerPreisAm(p, '2026-06-01').preis_cent, 100);
  assert.equal(A.eigenerPreisAm(p, '2025-12-31'), null);
});

test('Basis je Gebinde: Stück und Meter 1, kg aus kg_fuellung oder Füllmenge, Liter nur aus Füllmenge in l', () => {
  assert.equal(A.basisJeGebinde({}, 'stueck'), 1);
  assert.equal(A.basisJeGebinde({}, 'm'), 1);
  assert.equal(A.basisJeGebinde({ kg_fuellung: '11' }, 'kg'), 11);
  assert.equal(A.basisJeGebinde({ fuellmenge: '5', fuellmenge_einheit: 'kg' }, 'kg'), 5);
  assert.equal(A.basisJeGebinde({}, 'kg'), null);
  assert.equal(A.basisJeGebinde({ fuellmenge: '20', fuellmenge_einheit: 'l' }, 'l'), 20);
  assert.equal(A.basisJeGebinde({ fuellmenge: '20', fuellmenge_einheit: 'kg' }, 'l'), null);
});

test('Einstand: eigener Preis vor Preisgruppe, sonst Gruppe, sonst nichts', () => {
  const gruppen = [{ ek_gruppe: 'propan', gueltig_ab: '2026-11-11', preis_netto: '1.52', preisbasis: 'kg' }];
  const propan = { ek_gruppe: 'propan', kg_fuellung: '11' };
  assert.equal(A.einstand(propan, 2, { gruppen }, '2026-12-11'), 3344);
  assert.equal(A.einstand(propan, 2, { eigene: [{ id: 1, gueltig_ab: '2026-12-01', preis_cent: 140, basis: 'kg' }], gruppen }, '2026-12-11'), 3080);
  // eigener Preis lässt sich nicht umrechnen (Liter ohne Füllmenge): Gruppe gilt
  assert.equal(A.einstand(propan, 1, { eigene: [{ id: 1, gueltig_ab: '2026-12-01', preis_cent: 99, basis: 'l' }], gruppen }, '2026-12-11'), 1672);
  assert.equal(A.einstand({ typ: 'Z' }, 3, { eigene: [{ id: 1, gueltig_ab: '2026-12-01', preis_cent: 2500, basis: 'stueck' }] }, '2026-12-11'), 7500);
  assert.equal(A.einstand({ typ: 'Z' }, 3, {}, '2026-12-11'), null);
});

test('Eingabe Einkaufspreis', () => {
  assert.deepEqual(A.pruefeEkPreis({ preis: '1,52', basis: 'kg', gueltig_ab: '2026-12-11', lieferant: ' Tyczka ' }),
    { preisCent: 152, basis: 'kg', gueltigAb: '2026-12-11', lieferant: 'Tyczka', notiz: null });
  assert.throws(() => A.pruefeEkPreis({ preis: '0', gueltig_ab: '2026-12-11' }), /Preis/);
  assert.throws(() => A.pruefeEkPreis({ preis: '1,525', gueltig_ab: '2026-12-11' }), /zwei Nachkommastellen/);
  assert.throws(() => A.pruefeEkPreis({ preis: '1', basis: 'karton', gueltig_ab: '2026-12-11' }), /Basis/);
  assert.throws(() => A.pruefeEkPreis({ preis: '1', gueltig_ab: '2026-02-30' }), /Gültig ab/);
});

test('Flaschenkonto: Anfangsstand plus Buchungen ab Stichtag, ohne Anfangsstand alle Buchungen', () => {
  const starts = [{ artikel_id: 2, artikel_nr: '7801200', menge: '12', stand_am: '2026-12-10' }];
  const tage = [
    { artikel_id: 2, artikel_nr: '7801200', tag: '2026-12-09', menge: '3' },   // vor dem Stichtag: im Anfangsstand schon drin
    { artikel_id: 2, artikel_nr: '7801200', tag: '2026-12-10', menge: '2' },
    { artikel_id: 2, artikel_nr: '7801200', tag: '2026-12-11', menge: '-1' },
    { artikel_id: 5, artikel_nr: '7803200', tag: '2026-12-11', menge: '4' },
  ];
  assert.deepEqual(A.flaschenkonto(starts, tage).map((z) => [z.artikel_nr, z.anfang, z.veraenderung, z.saldo, z.letzte]), [
    ['7801200', 12, 1, 13, '2026-12-11'],
    ['7803200', null, 4, 4, '2026-12-11'],
  ]);
  assert.deepEqual(A.flaschenkonto([{ artikel_id: 7, artikel_nr: 'X', menge: 5, stand_am: '2026-12-01' }], []).map((z) => z.saldo), [5]);
});

test('Eingabe Anfangsstand', () => {
  assert.deepEqual(A.pruefeAnfang({ kunde_nr: '10023', artikel_nr: '7801200', menge: '-2', stand_am: '2026-12-11' }),
    { kundeNr: '10023', artikelNr: '7801200', menge: -2, standAm: '2026-12-11', notiz: null });
  assert.throws(() => A.pruefeAnfang({ artikel_nr: 'x', menge: 1, stand_am: '2026-12-11' }), /Kundennummer/);
  assert.throws(() => A.pruefeAnfang({ kunde_nr: '1', artikel_nr: 'x', menge: 'viel', stand_am: '2026-12-11' }), /Menge/);
});

test('PR 8d: sichtbarFuer – aus heißt für niemanden, leere Liste für alle, sonst Name oder E-Mail', () => {
  const R = require('../src/utils/wawiRegeln');
  const s = (aktiv, nur) => ({ aktiv, werte: { nur_fuer: nur } });
  assert.equal(R.sichtbarFuer(s(false, ''), { username: 'klaus' }), false);
  assert.equal(R.sichtbarFuer(s(true, ''), { username: 'chef' }), true);
  assert.equal(R.sichtbarFuer(s(true, 'klaus'), { username: 'Klaus' }), true);
  assert.equal(R.sichtbarFuer(s(true, 'klaus'), { username: 'chef', email: 'chef@x.de' }), false);
  assert.equal(R.sichtbarFuer(s(true, 'a@x.de'), { username: 'a', email: 'A@x.de' }), true);
  assert.equal(R.sichtbarFuer(s(true, 'klaus'), undefined), false);
  assert.deepEqual(R.personenListe(' Klaus,klaus; sepp  '), ['klaus', 'sepp']);
});
