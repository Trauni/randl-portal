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

test('Leergewicht: Flasche hat ihr eigenes, Füllung nimmt das ihrer Pfand- oder Nutzungsflasche', () => {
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

const { planeUmzug } = require('../src/utils/leergewichtUmzug');

test('Umzug: Nutzung mit Typ F wird S; Leergewicht wandert an die Flasche, Abweichungen bleiben', () => {
  const p = planeUmzug([
    { artikel_nr: 'K1', bezeichnung: 'Nutzung 11', typ: 'F', leergewicht_kg: null },
    { artikel_nr: 'F1', bezeichnung: 'Propan 11 Kauf', typ: 'F', kaufflasche_artikel_nr: 'K1', leergewicht_kg: '12.50' },
    { artikel_nr: 'F1b', bezeichnung: 'Propan 11 Kauf Alt', typ: 'F', kaufflasche_artikel_nr: 'K1', leergewicht_kg: 12.5 },
    { artikel_nr: 'P2', bezeichnung: 'Pfand Acetylen', typ: 'P', leergewicht_kg: 20 },
    { artikel_nr: 'F2', bezeichnung: 'Acetylen 10', typ: 'F', pfand_artikel_nr: 'P2', leergewicht_kg: 19.2 },
    { artikel_nr: 'P3', bezeichnung: 'Pfand 33', typ: 'P', leergewicht_kg: 35 },
    { artikel_nr: 'F3', bezeichnung: 'Propan 33', typ: 'F', pfand_artikel_nr: 'P3', leergewicht_kg: 35 },
    { artikel_nr: 'F4', bezeichnung: 'ohne Flasche', typ: 'F', leergewicht_kg: 9 },
  ]);
  assert.deepEqual(p.typNachS.map((z) => z.artikel_nr), ['K1']);
  assert.deepEqual(p.flascheSetzen.map((z) => [z.artikel_nr, z.kg]), [['K1', 12.5]]);
  assert.deepEqual(p.fuellungLeeren.map((z) => z.artikel_nr).sort(), ['F1', 'F1b', 'F3']);
  assert.equal(p.melden.length, 2); // F2 weicht ab, F4 ohne Flasche
});

test('NUTZUNG-Präfix: Artikelliste, Stamm-Zuordnung und Typ beim Neuanlegen (#682)', () => {
  const { alsListenArtikel } = require('../src/services/lexwareAlle');
  const { typVon } = require('../src/services/stammNeuAusLexware');
  const { sparteVon } = require('../src/utils/lexwareArtikelAnalyse');
  assert.deepEqual(alsListenArtikel([{ id: 'a', articleNumber: 'NUTZUNG-2801000', title: 'Camping Leergut 5 kg' }]).map((a) => a.articleNumber), ['NUTZUNG-2801000']);
  assert.equal(typVon('NUTZUNG', 'x'), 'S');
  assert.equal(sparteVon('NUTZUNG'), 'Gashandel');
  assert.equal(require('../src/utils/artikelListe').stammNr('NUTZUNG-2801000'), '2801000');
});
