// Zeltplaner: Böden, freie Flächen und Nummerierung (#609).
const test = require('node:test');
const assert = require('node:assert');

const boden = () => import('../client/src/utils/zeltBoden.js');
const geo = () => import('../client/src/utils/zeltGeometrie.js');

test('Bodenmengen: m² je Bodenart, gleiche Art doppelt belegt zählt einmal, ohne Boden fehlt', async () => {
  const { bodenMengen } = await boden();
  const zelte = [
    { type: 'wein', len: 18, x: 0, y: 0, rot: 0, boden: 'holz' },   // 216 m²
    { type: 'gala', len: 12, x: 18, y: 0, rot: 1, boden: 'holz' },  // 72 m²
    { type: 'pagode', len: 6, x: 0, y: 12, rot: 0, boden: 'keiner' },
  ];
  const flaechen = [
    { x: 9, y: 12, w: 9, h: 6, boden: 'holz_hell' },                // Terrasse 54 m²
    { x: 1, y: 1, w: 4, h: 4, boden: 'holz' },                      // liegt im Weinzelt, gleiche Art
    { x: 10, y: 3, w: 6, h: 5, boden: 'keiner' },                   // Tanzfläche nur markiert
  ];
  assert.deepStrictEqual(bodenMengen(zelte, flaechen), [
    { boden: 'holz', label: 'Holzboden', m2: 288 },
    { boden: 'holz_hell', label: 'Holzboden hell', m2: 54 },
  ]);
  assert.deepStrictEqual(bodenMengen([{ type: 'gala', len: 12, x: 0, y: 0, rot: 0 }]), [], 'alte Layouts ohne Boden');
});

test('Nummerieren: zeilenweise von links oben, kleine Versätze bleiben in der Zeile', async () => {
  const { nummerierFolge } = await boden();
  // zwei Reihen à 3 Tische, absichtlich durcheinander und leicht versetzt
  const t = (x, y) => ({ x, y, w: 2.2, h: 0.8 });
  const rects = [t(5, 4), t(0, 0.1), t(2.5, 0), t(0, 4.2), t(5, 0.05), t(2.5, 4)];
  const folge = nummerierFolge(rects).map((i) => `${rects[i].x}/${Math.round(rects[i].y)}`);
  assert.deepStrictEqual(folge, ['0/0', '2.5/0', '5/0', '0/4', '2.5/4', '5/4']);
});

test('Nummerieren: hochkant gestellte Tischreihen werden spaltenweise gezählt', async () => {
  const { nummerierFolge } = await boden();
  const t = (x, y) => ({ x, y, w: 0.8, h: 2.2 });
  const rects = [t(3, 0), t(0, 2.5), t(0, 0), t(3, 2.5)];
  assert.deepStrictEqual(nummerierFolge(rects), [2, 1, 0, 3]);
  assert.deepStrictEqual(nummerierFolge([]), []);
});

test('Flächen aus Daten: Unbekanntes wird bereinigt, leere fallen weg', async () => {
  const { flaechenAusDaten } = await boden();
  assert.deepStrictEqual(flaechenAusDaten(undefined), []);
  assert.deepStrictEqual(
    flaechenAusDaten([{ name: 'Bühne', x: '2', y: 1, w: 6, h: 3, boden: 'gibtsnicht', rand: 'x' }, { w: 0, h: 3 }, null]),
    [{ name: 'Bühne', x: 2, y: 1, w: 6, h: 3, boden: 'keiner', rand: 'gestrichelt' }],
  );
});

test('Schrift auf Farbe: hell auf dunkel, dunkel auf hell', async () => {
  const { schriftAuf } = await boden();
  assert.strictEqual(schriftAuf('#2f2f2f'), '#ffffff');
  assert.strictEqual(schriftAuf('#e3cfa6'), '#1f1d1a');
  assert.strictEqual(schriftAuf('kaputt'), '#ffffff');
});

test('Objekte auf der Terrasse gelten als drin, daneben nicht', async () => {
  const { innerhalb, zeltRechteck } = await geo();
  const flaechen = [zeltRechteck({ type: 'wein', len: 18, x: 0, y: 0, rot: 0 }), { x: 9, y: 12, w: 9, h: 6 }];
  assert.ok(innerhalb({ x: 10, y: 13, w: 1, h: 1 }, flaechen), 'Stehtisch auf der Terrasse');
  assert.ok(innerhalb({ x: 10, y: 11.5, w: 1, h: 1 }, flaechen), 'über der Kante Zelt/Terrasse');
  assert.ok(!innerhalb({ x: 2, y: 13, w: 1, h: 1 }, flaechen), 'neben der Terrasse');
});

test('Einrasten für beliebige Rechtecke: Terrasse springt an die Zeltkante', async () => {
  const { einrastVersatz } = await geo();
  assert.deepStrictEqual(einrastVersatz({ x: 9.3, y: 12.4, w: 9, h: 6 }, [{ x: 0, y: 0, w: 18, h: 12 }]), { dx: -0.3, dy: -0.4 });
});
