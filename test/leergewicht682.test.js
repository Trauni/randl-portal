const test = require('node:test');
const assert = require('node:assert/strict');
const { leergewichtFuer } = require('../src/utils/leergewicht');
const { gewichtZu } = require('../src/services/fahrerTourDruck');
const { artikelFelder } = require('../src/routes/api/fahrer/touren');

const stamm = {
  P11: { artikel_nr: 'P11', typ: 'P', leergewicht_kg: '12.50' },
  S5: { artikel_nr: 'S5', typ: 'S', leergewicht_kg: 6 },
  PX: { artikel_nr: 'PX', typ: 'P', leergewicht_kg: null },
  F11: { artikel_nr: 'F11', typ: 'F', pfand_artikel_nr: 'P11', fuellgewicht_kg: 11, leergewicht_kg: null },
  F5: { artikel_nr: 'F5', typ: 'F', kaufflasche_artikel_nr: 'S5', fuellgewicht_kg: 5, leergewicht_kg: null },
  FALT: { artikel_nr: 'FALT', typ: 'F', pfand_artikel_nr: 'PX', fuellgewicht_kg: 2, leergewicht_kg: '19.20' },
  FOHNE: { artikel_nr: 'FOHNE', typ: 'F', fuellgewicht_kg: 3, leergewicht_kg: 9 },
};
const such = (nr) => stamm[nr];

test('Leergewicht: Flasche hat ihr eigenes, Füllung nimmt das ihrer Pfand- oder Kaufflasche', () => {
  assert.equal(leergewichtFuer(stamm.P11, such), 12.5);
  assert.equal(leergewichtFuer(stamm.F11, such), 12.5);
  assert.equal(leergewichtFuer(stamm.F5, such), 6);
});

test('Leergewicht: Füllung ohne Flasche hat keins; alter Wert an der Füllung gilt nur, solange die Flasche keins hat', () => {
  assert.equal(leergewichtFuer(stamm.FOHNE, such), null);
  assert.equal(leergewichtFuer(stamm.FALT, such), 19.2);
  assert.equal(leergewichtFuer({ ...stamm.FALT, pfand_artikel_nr: 'P11' }, such), 12.5);
});

test('Tourausdruck: brutto = Füllung + Leergewicht der Flasche', () => {
  assert.deepEqual(gewichtZu(stamm.F11, stamm), { netto: 11, brutto: 23.5 });
  assert.deepEqual(gewichtZu(stamm.FOHNE, stamm), { netto: 3, brutto: null });
});

test('Fahrer-App: leergewichtKg der Füllung kommt von ihrer Flasche', () => {
  const { artikel } = artikelFelder(Object.values(stamm), null);
  const nach = Object.fromEntries(artikel.map((a) => [a.id, a.leergewichtKg]));
  assert.equal(nach.F11, 12.5);
  assert.equal(nach.F5, 6);
  assert.equal(nach.FOHNE, null);
});
