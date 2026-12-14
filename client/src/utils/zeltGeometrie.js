// Zeltplaner: Zelte als eigene Rechtecke auf der Planfläche (angebaute Zelte).
// Alle Maße in Metern, x/y = linke obere Ecke. rot 0: Länge waagrecht, rot 1: senkrecht.
// Reine Funktionen ohne React, getestet in test/zeltplanerAnbau.test.js.

// Zelttypen bleiben bewusst im Code (kein Stammdatenfall), 1:1 aus TENTS in zeltplaner.html.
export const TENTS = {
  gala:   { label: 'Galazelt',         w: 6,  raster: 3, min: 3, recMax: 21, techMax: 30, hint: 'Über 21 m technisch möglich, optisch aber ein langer Schlauch.' },
  wein:   { label: 'Weinzelt',         w: 12, raster: 3, min: 6, recMax: 36, techMax: 42, hint: 'Pagode kann angebaut werden.' },
  pagode: { label: 'Pagode (Reihe)',   w: 6,  raster: 6, min: 6, recMax: 18, techMax: 18, hint: '3 Einheiten vorhanden: als Reihe oder als L-Form aus zwei Zelten.' },
  falt36: { label: 'Faltzelt 3 × 6 m', w: 3,  raster: 6, min: 6, recMax: 6,  techMax: 6,  hint: 'Für Bestuhlungsplanung kaum relevant.' },
  falt48: { label: 'Faltzelt 4 × 8 m', w: 4,  raster: 8, min: 8, recMax: 8,  techMax: 8,  hint: 'Für Bestuhlungsplanung kaum relevant.' },
};

// Kombinationen, die tatsächlich gebaut werden. Alles andere geht, bekommt aber einen Hinweis.
const UEBLICH = new Set(['pagode+wein', 'pagode+pagode']);
export const PAGODEN_VORHANDEN = 3; // Einheiten à 6 m

const EPS = 0.01;
export const EINRASTEN_M = 0.6; // Abstand, ab dem eine Zeltkante an einer anderen einrastet

const r3 = v => Math.round(v * 1000) / 1000;

/** Grundfläche eines Zelts als Rechteck { x, y, w, h }. */
export function zeltRechteck(z) {
  const T = TENTS[z.type];
  const breite = T ? T.w : 0;
  return z.rot ? { x: z.x, y: z.y, w: breite, h: z.len } : { x: z.x, y: z.y, w: z.len, h: breite };
}

/** Schnittfläche zweier Rechtecke in m² (0, wenn sie sich nur berühren). */
export function schnitt(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > EPS && h > EPS ? w * h : 0;
}

/** Exakte Fläche der Vereinigung mehrerer Rechtecke (Koordinaten-Kompression). */
export function vereinigungsflaeche(rects) {
  const liste = rects.filter(r => r.w > 0 && r.h > 0);
  if (!liste.length) return 0;
  const xs = [...new Set(liste.flatMap(r => [r.x, r.x + r.w]))].sort((a, b) => a - b);
  const ys = [...new Set(liste.flatMap(r => [r.y, r.y + r.h]))].sort((a, b) => a - b);
  let flaeche = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const mx = (xs[i] + xs[i + 1]) / 2;
    for (let j = 0; j < ys.length - 1; j++) {
      const my = (ys[j] + ys[j + 1]) / 2;
      if (liste.some(r => mx > r.x && mx < r.x + r.w && my > r.y && my < r.y + r.h)) {
        flaeche += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
      }
    }
  }
  return flaeche;
}

/** Liegt das Rechteck vollständig innerhalb der Zelte? Über eine Naht zweier Zelte hinweg zählt als drin. */
export function imZelt(rect, zelte) {
  return innerhalb(rect, zelte.map(zeltRechteck));
}

/** Liegt das Rechteck vollständig in der Vereinigung der Flächen (Zelte, Terrasse …)? */
export function innerhalb(rect, flaechen) {
  const teile = flaechen.map(t => {
    const x0 = Math.max(rect.x, t.x), y0 = Math.max(rect.y, t.y);
    const x1 = Math.min(rect.x + rect.w, t.x + t.w), y1 = Math.min(rect.y + rect.h, t.y + t.h);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  });
  return vereinigungsflaeche(teile) >= rect.w * rect.h - 0.0005;
}

/** Berühren sich zwei Zelte an einer Kante (gemeinsame Strecke > 5 cm), ohne sich zu überlappen? */
export function beruehren(a, b) {
  const A = zeltRechteck(a), B = zeltRechteck(b);
  if (schnitt(A, B) > 0) return false;
  const yUeber = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
  const xUeber = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
  const senkrecht = (Math.abs(A.x + A.w - B.x) < EPS || Math.abs(B.x + B.w - A.x) < EPS) && yUeber > 0.05;
  const waagrecht = (Math.abs(A.y + A.h - B.y) < EPS || Math.abs(B.y + B.h - A.y) < EPS) && xUeber > 0.05;
  return senkrecht || waagrecht;
}

/**
 * Einrasten beim Ziehen: verschiebt das Zelt so, dass seine Kanten an Kanten der anderen
 * Zelte anliegen, wenn sie näher als EINRASTEN_M sind. Liefert { x, y }.
 */
export function einrasten(zelt, andere, abstand = EINRASTEN_M) {
  const v = einrastVersatz(zeltRechteck(zelt), andere.map(zeltRechteck), abstand);
  return { x: r3(zelt.x + v.dx), y: r3(zelt.y + v.dy) };
}

/** Versatz { dx, dy }, mit dem Rechteck R an Kanten der anderen Rechtecke anliegt (0, wenn keine nah genug). */
export function einrastVersatz(R, rects, abstand = EINRASTEN_M) {
  const besterVersatz = (eigene, fremde) => {
    let best = null;
    for (const e of eigene) for (const f of fremde) {
      const d = f - e;
      if (Math.abs(d) <= abstand && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    }
    return best ?? 0;
  };
  const dx = besterVersatz([R.x, R.x + R.w], rects.flatMap(o => [o.x, o.x + o.w]));
  const dy = besterVersatz([R.y, R.y + R.h], rects.flatMap(o => [o.y, o.y + o.h]));
  return { dx: r3(dx), dy: r3(dy) };
}

/** Umrandung aller Zelte { x, y, w, h }. */
export function umriss(zelte) {
  const rs = zelte.map(zeltRechteck);
  if (!rs.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...rs.map(r => r.x)), y0 = Math.min(...rs.map(r => r.y));
  const x1 = Math.max(...rs.map(r => r.x + r.w)), y1 = Math.max(...rs.map(r => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Neues Zelt rechts an das Zelt „an“ (sonst das zuletzt angelegte) setzen, oben bündig, anliegend. */
export function anbauPosition(zelte, type, an = zelte[zelte.length - 1]) {
  const T = TENTS[type];
  const len = Math.min(Math.max(T.min, 6), T.techMax); // Anbau startet klein: Pagode 6 m, Galazelt 6 m
  if (!zelte.length) return { type, len, x: 0, y: 0, rot: 0 };
  const R = zeltRechteck(an);
  return { type, len, x: r3(R.x + R.w), y: r3(R.y), rot: 0 };
}

/** Kurzbezeichnung, z. B. „Weinzelt 21 m + Pagode 6 m“. */
export function zelteText(zelte) {
  return zelte.map(z => `${TENTS[z.type]?.label.replace(' (Reihe)', '') || z.type} ${z.len} m`).join(' + ');
}

/**
 * Hinweise zu den Zelten für die Auswertung: Länge über Empfehlung, Überlappung,
 * freistehende Zelte, unübliche Kombinationen, zu viele Pagoden. level 'w' = Warnung, 'o' = Info.
 */
export function zeltHinweise(zelte) {
  const hinweise = [];
  const name = z => TENTS[z.type]?.label || z.type;
  zelte.forEach(z => {
    const T = TENTS[z.type];
    if (T && z.len > T.recMax) hinweise.push({ level: 'w', text: `${name(z)}: ${z.len} m überschreitet die empfohlene Länge von ${T.recMax} m.` });
  });
  if (zelte.length < 2) return hinweise;

  let ueberlappt = false;
  const kombis = new Set();
  zelte.forEach((a, i) => zelte.slice(i + 1).forEach(b => {
    if (schnitt(zeltRechteck(a), zeltRechteck(b)) > 0) ueberlappt = true;
    if (beruehren(a, b)) {
      const key = [a.type, b.type].sort().join('+');
      if (!UEBLICH.has(key)) kombis.add(key);
    }
  }));
  if (ueberlappt) hinweise.push({ level: 'w', text: 'Zelte überlappen sich – Kanten aneinander ziehen, sie rasten ein.' });
  const frei = zelte.filter(z => !zelte.some(o => o !== z && beruehren(z, o)));
  if (frei.length) hinweise.push({ level: 'o', text: `${frei.length} Zelt${frei.length === 1 ? ' steht' : 'e stehen'} frei, ohne Anbau.` });
  kombis.forEach(key => {
    const [a, b] = key.split('+').map(t => TENTS[t]?.label || t);
    hinweise.push({ level: 'w', text: `${a} an ${b} ist keine übliche Kombination – vor dem Angebot klären.` });
  });
  const pagoden = zelte.filter(z => z.type === 'pagode').reduce((s, z) => s + z.len / 6, 0);
  if (pagoden > PAGODEN_VORHANDEN) hinweise.push({ level: 'w', text: `${pagoden} Pagoden-Einheiten geplant, vorhanden sind ${PAGODEN_VORHANDEN}.` });
  return hinweise;
}

/** Zelte aus gespeicherten Daten. Alte Layouts kennen nur ein Zelt (tent_type/tent_len) bei 0/0. */
export function zelteAusDaten(data, tentType, tentLen) {
  const liste = Array.isArray(data?.tents) && data.tents.length
    ? data.tents
    : [{ type: data?.tent?.type || tentType, len: Number(data?.tent?.len ?? tentLen), x: 0, y: 0, rot: 0 }];
  return liste
    .filter(z => TENTS[z.type])
    .map(z => ({ type: z.type, len: Number(z.len), x: Number(z.x) || 0, y: Number(z.y) || 0, rot: z.rot ? 1 : 0,
      boden: typeof z.boden === 'string' ? z.boden : 'keiner' }));
}
