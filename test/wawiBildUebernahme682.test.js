/** #682 PR 8b: Planung der Übernahme der Shop-Bilder. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planeBildUebernahme, dateiListe } = require('../src/utils/wawiBildUebernahme');

const stamm = [{ id: 1, artikel_nr: '7801100' }, { id: 2, artikel_nr: '7801200' }, { id: 3, artikel_nr: 'T015' }];

test('hochgeladen geht vor Standard, aber nur wenn die CMS-Config es führt', () => {
  const l = dateiListe([{ name: 'RG-7801100.jpg', pfad: '/s/a' }, { name: 'RG-T015.jpg', pfad: '/s/b' }],
    [{ name: 'RG-7801100.jpg', pfad: '/h/a' }, { name: 'RG-T015.jpg', pfad: '/h/b' }], { 'products/RG-7801100.jpg': 123 });
  assert.deepEqual(l.map((d) => [d.name, d.quelle, d.pfad]), [['RG-7801100.jpg', 'hochgeladen', '/h/a'], ['RG-T015.jpg', 'standard', '/s/b']]);
});

test('Zuordnung über die Nummer ohne Präfix; schon bebildert, doppelt und unbekannt werden gemeldet', () => {
  const dateien = ['RG-7801100.jpg', 'NRG-7801100.jpg', 'PFAND-7801200.jpg', 'RG-T015.jpg', 'RG-9999.jpg', 'T015.jpg'].map((name) => ({ name, quelle: 'standard', pfad: `/s/${name}` }));
  const p = planeBildUebernahme(dateien, stamm, new Set([2]));
  assert.deepEqual(p.zeilen.map((z) => [z.artikel_nr, z.datei]), [['7801100', 'NRG-7801100.jpg'], ['T015', 'RG-T015.jpg']]);
  assert.deepEqual(p.schonBild, ['7801200 (PFAND-7801200.jpg)']);
  assert.equal(p.doppelt.length, 2);
  assert.deepEqual(p.ohneArtikel, ['RG-9999.jpg']);
});

test('zwei Bilder für einen Artikel: das hochgeladene gewinnt', () => {
  const p = planeBildUebernahme([{ name: 'NRG-7801100.jpg', quelle: 'standard' }, { name: 'RG-7801100.jpg', quelle: 'hochgeladen' }], stamm);
  assert.deepEqual(p.zeilen.map((z) => z.datei), ['RG-7801100.jpg']);
});
