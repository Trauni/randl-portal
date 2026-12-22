/** #682: Filter für Bestände und Bestellvorschlag (Anzeige und PDF). */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const z = (artikel_nr, o = {}) => ({ artikel_nr, bezeichnung: 'x', voll: 0, leer: 0, stueck: 0, reserviert: 0, verfuegbar: 0, mindest: null, stufe: null, ...o });
const nrn = (l) => l.map((a) => a.artikel_nr || a.artikelNr);

test('Bestände: Mit Bestand, Mindestbestand auch mit 0, unter Mindest, alle, Suche', async () => {
  const { filtereBestand } = await import('../client/src/utils/wawiFilter.js');
  const l = [z('A', { voll: 5, verfuegbar: 5 }), z('B', { mindest: 2 }), z('C', { bezeichnung: 'Propan 11 kg' }), z('D', { voll: 3, verfuegbar: 3, mindest: 3 }), z('E', { reserviert: 1, verfuegbar: -1 })];
  assert.deepEqual(nrn(filtereBestand(l)), ['A', 'D', 'E']);
  assert.deepEqual(nrn(filtereBestand(l, { filter: 'mindest' })), ['B', 'D']);
  assert.deepEqual(nrn(filtereBestand(l, { filter: 'nachbestellen' })), ['B'], 'auch ohne Warnlauf');
  assert.equal(filtereBestand(l, { filter: 'alle' }).length, 5);
  assert.deepEqual(nrn(filtereBestand(l, { filter: 'alle', suche: ' PROPAN' })), ['C']);
});

test('Bestellvorschlag: Was fehlt nimmt Zeilen mit eigener Menge mit', async () => {
  const { filtereVorschlag } = await import('../client/src/utils/wawiFilter.js');
  const l = [{ artikelId: 1, artikelNr: 'A', fehlt: 2, mindest: 2 }, { artikelId: 2, artikelNr: 'B', fehlt: 0, mindest: 1 }, { artikelId: 3, artikelNr: 'C', fehlt: 0, mindest: null }];
  assert.deepEqual(nrn(filtereVorschlag(l)), ['A']);
  assert.deepEqual(nrn(filtereVorschlag(l, { mengen: { 3: '4' } })), ['A', 'C']);
  assert.deepEqual(nrn(filtereVorschlag(l, { filter: 'mindest' })), ['A', 'B']);
  assert.equal(filtereVorschlag(l, { filter: 'alle' }).length, 3);
});
