// Zeltplaner: angebaute Zelte (Geometrie) und Löschrecht für gespeicherte Layouts.
const test = require('node:test');
const assert = require('node:assert');
const { darfLoeschen, zelteKurz } = require('../src/services/zeltLayouts');

const geo = () => import('../client/src/utils/zeltGeometrie.js');

test('Zelt als Rechteck: gedreht tauschen Länge und Breite', async () => {
  const { zeltRechteck } = await geo();
  assert.deepStrictEqual(zeltRechteck({ type: 'wein', len: 21, x: 0, y: 0, rot: 0 }), { x: 0, y: 0, w: 21, h: 12 });
  assert.deepStrictEqual(zeltRechteck({ type: 'pagode', len: 6, x: 21, y: 0, rot: 1 }), { x: 21, y: 0, w: 6, h: 6 });
});

test('Fläche zählt Überlappungen nur einmal', async () => {
  const { vereinigungsflaeche } = await geo();
  assert.strictEqual(vereinigungsflaeche([{ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }]), 175);
  assert.strictEqual(vereinigungsflaeche([{ x: 0, y: 0, w: 21, h: 12 }, { x: 21, y: 0, w: 6, h: 6 }]), 288);
});

test('Objekt über der Naht zweier angebauter Zelte steht im Zelt, über die Ecke hinaus nicht', async () => {
  const { imZelt } = await geo();
  const zelte = [{ type: 'wein', len: 21, x: 0, y: 0, rot: 0 }, { type: 'pagode', len: 6, x: 21, y: 0, rot: 0 }];
  assert.ok(imZelt({ x: 20, y: 1, w: 2, h: 1 }, zelte), 'über die Naht');
  assert.ok(!imZelt({ x: 22, y: 5.5, w: 1, h: 1 }, zelte), 'ragt unter der Pagode heraus');
  assert.ok(!imZelt({ x: -0.5, y: 1, w: 1, h: 1 }, zelte), 'ragt links heraus');
});

test('Einrasten: Zelt springt an die Kante, wenn es nah genug ist', async () => {
  const { einrasten, beruehren } = await geo();
  const wein = { type: 'wein', len: 21, x: 0, y: 0, rot: 0 };
  const pagode = { type: 'pagode', len: 6, x: 21.4, y: 0.3, rot: 0 };
  const p = einrasten(pagode, [wein]);
  assert.deepStrictEqual(p, { x: 21, y: 0 });
  assert.ok(beruehren({ ...pagode, ...p }, wein));
  assert.deepStrictEqual(einrasten({ ...pagode, x: 25, y: 3 }, [wein]), { x: 25, y: 3 }, 'zu weit weg: bleibt');
});

test('Hinweise: übliche Kombination still, unübliche und zu viele Pagoden gemeldet', async () => {
  const { zeltHinweise } = await geo();
  const wein = { type: 'wein', len: 21, x: 0, y: 0, rot: 0 };
  assert.deepStrictEqual(zeltHinweise([wein, { type: 'pagode', len: 6, x: 21, y: 0, rot: 0 }]), []);
  const unueblich = zeltHinweise([wein, { type: 'falt36', len: 6, x: 21, y: 0, rot: 0 }]).map(h => h.text).join(' ');
  assert.match(unueblich, /keine übliche Kombination/);
  const pagoden = zeltHinweise([
    { type: 'pagode', len: 18, x: 0, y: 0, rot: 0 }, { type: 'pagode', len: 6, x: 0, y: 6, rot: 1 },
  ]).map(h => h.text).join(' ');
  assert.match(pagoden, /4 Pagoden-Einheiten geplant, vorhanden sind 3/);
});

test('Alte Layouts mit nur einem Zelt laden als ein Zelt bei 0/0', async () => {
  const { zelteAusDaten } = await geo();
  assert.deepStrictEqual(zelteAusDaten({ objs: [] }, 'gala', '12.00'), [{ type: 'gala', len: 12, x: 0, y: 0, rot: 0, boden: 'keiner' }]);
  const neu = { tents: [{ type: 'wein', len: 21, x: 0, y: 0, rot: 0 }, { type: 'pagode', len: 6, x: 21, y: 0, rot: 1 }] };
  assert.strictEqual(zelteAusDaten(neu, 'wein', 21).length, 2);
  assert.deepStrictEqual(zelteKurz(JSON.stringify(neu), 'wein', 21), [{ type: 'wein', len: 21 }, { type: 'pagode', len: 6 }]);
  assert.deepStrictEqual(zelteKurz('{"objs":[]}', 'gala', '12.00'), [{ type: 'gala', len: 12 }]);
});

test('Löschen: Ersteller und Geschäftsführung ja, andere nein, Werks-Referenzen nie', () => {
  const eigenes = { is_reference: 0, created_by: 7 };
  assert.ok(darfLoeschen(eigenes, 7, []));
  assert.ok(!darfLoeschen(eigenes, 8, ['zeltverleih']));
  assert.ok(darfLoeschen(eigenes, 8, ['geschaeftsfuehrung']));
  assert.ok(!darfLoeschen({ is_reference: 1, created_by: null }, 7, ['geschaeftsfuehrung']));
  assert.ok(!darfLoeschen(eigenes, null, []));
});

test('Anbau: neues Zelt 6 m, rechts bündig am gewählten Zelt', async () => {
  const { anbauPosition, beruehren } = await geo();
  const wein = { type: 'wein', len: 21, x: 0, y: 0, rot: 0 };
  const pagode = { type: 'pagode', len: 6, x: 21, y: 6, rot: 0 };
  const neu = anbauPosition([wein, pagode], 'falt36', pagode);
  assert.deepStrictEqual(neu, { type: 'falt36', len: 6, x: 27, y: 6, rot: 0 });
  assert.ok(beruehren(neu, pagode));
  assert.strictEqual(anbauPosition([wein], 'pagode').len, 6);
  assert.strictEqual(anbauPosition([wein], 'falt48').len, 8);
});
