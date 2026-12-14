// Zeltplaner: Böden, freie Flächen (Tanzfläche, Bühne, Terrasse …) und Beschriftungen.
// Reine Funktionen ohne React, getestet in test/zeltplanerBoden.test.js.
// Maße in Metern, x/y = linke obere Ecke (wie in zeltGeometrie.js).

import { zeltRechteck, vereinigungsflaeche } from './zeltGeometrie.js';

// Bodenarten. Farbe für die Darstellung, dielen = Holzstruktur zeichnen.
// Die Liste ist bewusst im Code wie die Zelttypen; anpassen, wenn sich der Mietbestand ändert.
export const BOEDEN = {
  keiner:      { label: 'Ohne Boden',         farbe: null },
  holz_hell:   { label: 'Holzboden hell',     farbe: '#e3cfa6', dielen: true },
  holz:        { label: 'Holzboden',          farbe: '#c9ab80', dielen: true },
  holz_dunkel: { label: 'Holzboden dunkel',   farbe: '#9e7c58', dielen: true },
  teppich:     { label: 'Teppich anthrazit',  farbe: '#5d6168' },
  teppich_rot: { label: 'Teppich rot',        farbe: '#9b3030' },
  rasen:       { label: 'Kunstrasen',         farbe: '#79a356' },
  tanz:        { label: 'Tanzboden schwarz',  farbe: '#2f2f2f' },
  buehne:      { label: 'Bühne',              farbe: '#a1806f' },
};

export const bodenArt = (key) => (BOEDEN[key] ? key : 'keiner');

// Vorlagen für freie Flächen. aussen = unter den Zelten anlegen statt im gewählten Zelt.
export const FLAECHEN_VORLAGEN = {
  tanz:     { name: 'Tanzfläche', w: 6, h: 5, boden: 'keiner', rand: 'gestrichelt' },
  buehne:   { name: 'Bühne',      w: 6, h: 3, boden: 'buehne', rand: 'durchgezogen' },
  terrasse: { name: 'Terrasse',   w: 9, h: 6, boden: 'holz_hell', rand: 'durchgezogen', aussen: true },
  frei:     { name: 'Fläche',     w: 4, h: 4, boden: 'keiner', rand: 'gestrichelt' },
};

const r2 = (v) => Math.round(v * 100) / 100;

/** Flächen aus gespeicherten Daten, unbrauchbare Einträge fallen weg. */
export function flaechenAusDaten(liste) {
  if (!Array.isArray(liste)) return [];
  return liste
    .filter((f) => f && Number(f.w) > 0 && Number(f.h) > 0)
    .map((f) => ({
      name: typeof f.name === 'string' ? f.name : '',
      x: Number(f.x) || 0, y: Number(f.y) || 0, w: Number(f.w), h: Number(f.h),
      boden: bodenArt(f.boden),
      rand: f.rand === 'durchgezogen' ? 'durchgezogen' : 'gestrichelt',
    }));
}

/**
 * Bodenmengen für die Stückliste: m² je Bodenart über Zelte und Flächen.
 * Gleiche Bodenart, die sich überdeckt, zählt einmal. Liefert [{ boden, label, m2 }] nach Fläche absteigend.
 */
export function bodenMengen(zelte, flaechen = []) {
  const je = {};
  const add = (boden, rect) => {
    const b = bodenArt(boden);
    if (b === 'keiner') return;
    (je[b] = je[b] || []).push(rect);
  };
  zelte.forEach((z) => add(z.boden, zeltRechteck(z)));
  flaechen.forEach((f) => add(f.boden, { x: f.x, y: f.y, w: f.w, h: f.h }));
  return Object.entries(je)
    .map(([boden, rects]) => ({ boden, label: BOEDEN[boden].label, m2: r2(vereinigungsflaeche(rects)) }))
    .sort((a, b) => b.m2 - a.m2);
}

/**
 * Reihenfolge zum Durchnummerieren: zeilenweise von oben nach unten, in der Zeile von links
 * nach rechts (wie man einen Plan liest). Stehen die meisten Objekte hochkant (Tischreihen
 * senkrecht), wird spaltenweise gezählt. Rechtecke { x, y, w, h }; liefert die Indizes in Zählfolge.
 */
export function nummerierFolge(rects, toleranz = 0.5) {
  if (!rects.length) return [];
  const hoch = rects.filter((r) => r.h > r.w).length > rects.length / 2;
  const m = rects.map((r, i) => ({ i, a: hoch ? r.x + r.w / 2 : r.y + r.h / 2, b: hoch ? r.y + r.h / 2 : r.x + r.w / 2 }));
  m.sort((p, q) => p.a - q.a || p.b - q.b);
  const reihen = [];
  m.forEach((p) => {
    const reihe = reihen[reihen.length - 1];
    if (reihe && Math.abs(p.a - reihe.start) <= toleranz) reihe.glieder.push(p);
    else reihen.push({ start: p.a, glieder: [p] });
  });
  return reihen.flatMap((r) => r.glieder.sort((p, q) => p.b - q.b).map((p) => p.i));
}

/** Schwarz oder Weiß als Schrift auf dieser Hintergrundfarbe (#rrggbb). */
export function schriftAuf(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1f1d1a' : '#ffffff';
}
