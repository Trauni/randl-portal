// client/src/components/pages/zeltverleih/Zeltplaner.jsx
//
// React-Portierung von zeltplaner.html (getesteter Prototyp, 30.07.2026, hochgeladen 14.08.2026).
// Objekte werden wie im Original über die LINKE OBERE ECKE (x,y in Metern) gespeichert,
// Rotation ist ein Toggle (0/1 = 0°/90°), Drehen hält den Mittelpunkt.
//
// Dezember 2026:
//  - Angebaute Zelte: der Plan besteht aus mehreren Zelten (Rechtecke auf einer gemeinsamen
//    Fläche). Jedes Zelt hat oben links eine Griffleiste zum Ziehen; Kanten rasten an anderen
//    Zelten ein. Objekte dürfen über die Naht zweier Zelte stehen. Geometrie und Hinweise in
//    utils/zeltGeometrie.js (getestet in test/zeltplanerAnbau.test.js).
//  - Gespeicherte Referenzen sehen alle mit Zeltplaner; löschen dürfen Ersteller und GF.
//  - Neuer Look (#609): Bausteine, Farben aus den Variablen, funktioniert auch dunkel.
//  - Böden und Beschriftungen (#609): Bodenart je Zelt, freie Flächen (Tanzfläche, Bühne,
//    Terrasse …) mit eigenem Boden, Beschriftung je Objekt und Durchnummerieren der Auswahl.
//    Flächen zieht man wie Zelte an ihrem Reiter, die Ecke unten rechts ändert die Größe.
//    Rechenteil in utils/zeltBoden.js (getestet in test/zeltplanerBoden.test.js).
//
// Geometrie gegen den Regressionstest (BookStack Seite 189) nachgerechnet, mit einem Zelt bei 0/0:
//   Galazelt 12×6 m  → 80 Sitzplätze / 0,90 m² pro Sitzplatz / 47 % Belegung
//   Weinzelt 21×12 m → 128 Sitzplätze / 1,97 m² pro Sitzplatz / 34 % Belegung
//
// Fallstricke bewusst eingehalten:
//  - EIN gemeinsamer Maßstab PX für X und Y.
//  - Canvas bekommt echte Pixelmaße über style.width UND style.height, plus DPR-Skalierung.
//  - useRef + useEffect fürs Canvas, alle Listener werden beim Unmount abgeräumt.
//  - Maßstabsbalken "1 m" als Dauer-Sichtkontrolle gegen den Verzerrungs-Bug.
//  - Personenzahlen/Maße: "!== null" statt Kurzform prüfen (0 ist gültig).

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Panel } from '../../ui';
import { Seitenkopf, Meldung } from '../content/bausteine';
import {
  TENTS, zeltRechteck, vereinigungsflaeche, innerhalb, einrasten, einrastVersatz, umriss, anbauPosition,
  zelteText, zeltHinweise, zelteAusDaten,
} from '../../../utils/zeltGeometrie';
import {
  BOEDEN, FLAECHEN_VORLAGEN, bodenArt, flaechenAusDaten, bodenMengen, nummerierFolge, schriftAuf,
} from '../../../utils/zeltBoden';

const SNAP = 0.1;
const PAD = 34;
const GRIFF_H = 22; // Höhe der Griffleiste (Reiter über der oberen Zeltkante) in Pixeln
const FL_H = 20;    // Höhe des Reiters einer freien Fläche (innen an der oberen Kante) in Pixeln
const ECKE = 10;    // Griff zum Größe-Ändern einer gewählten Fläche, Kantenlänge in Pixeln
const FL_MIN = 0.5; // kleinste Flächenseite in Metern

const round2 = (v) => Math.round(v * 1000) / 1000;
const m2 = (v) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });
const flRect = (f) => ({ x: f.x, y: f.y, w: f.w, h: f.h });

// Dielen: feine Linien längs des Bodens, damit Holz als Holz erkennbar ist.
function zeichneBoden(ctx, boden, X0, Y0, W, H, px, quer) {
  const B = BOEDEN[boden];
  if (!B || !B.farbe) return;
  ctx.fillStyle = B.farbe;
  ctx.fillRect(X0, Y0, W, H);
  if (!B.dielen || px * 0.2 < 3) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(X0, Y0, W, H); ctx.clip();
  ctx.strokeStyle = 'rgba(70,45,20,0.18)'; ctx.lineWidth = 1;
  const schritt = px * 0.2; // 20-cm-Dielen
  ctx.beginPath();
  if (quer) for (let x = X0 + schritt; x < X0 + W; x += schritt) { ctx.moveTo(x, Y0); ctx.lineTo(x, Y0 + H); }
  else for (let y = Y0 + schritt; y < Y0 + H; y += schritt) { ctx.moveTo(X0, y); ctx.lineTo(X0 + W, y); }
  ctx.stroke();
  ctx.restore();
}

// Beschriftung mittig ins Objekt, so groß wie es passt; hochkant, wenn das Objekt hochkant steht.
function beschrifte(ctx, text, cx, cy, W, H, farbe) {
  const hoch = H > W * 1.3;
  const laenge = (hoch ? H : W) - 6, dicke = (hoch ? W : H) - 2;
  let gr = Math.min(16, Math.max(8, dicke * 0.6));
  ctx.font = `700 ${gr}px system-ui`;
  while (gr > 7 && ctx.measureText(text).width > laenge) { gr -= 1; ctx.font = `700 ${gr}px system-ui`; }
  ctx.save();
  ctx.translate(cx, cy);
  if (hoch) ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = farbe; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0, Math.max(10, laenge));
  ctx.restore();
}

// Farben: am Bildschirm aus den Portal-Variablen (hell/dunkel), beim PNG-Export immer hell.
const HELL = { text1: '#2b2926', text2: '#6b6660', border: '#d9d4cb', raster: '#eae6df', r: '#cc1111', bg: '#ffffff', warn: '#b3521f' };
function farben(el) {
  const css = getComputedStyle(el); // Variablen hängen an #root (hell über #root.light)
  const v = (n, f) => (css.getPropertyValue(n) || '').trim() || f;
  return { text1: v('--text1', HELL.text1), text2: v('--text2', HELL.text2), border: v('--border', HELL.border),
    raster: v('--bg3', HELL.raster), r: v('--r', HELL.r), bg: v('--bg1', HELL.bg), warn: v('--warn-fg', HELL.warn) };
}

// Außerhalb der Komponente, sonst würden Formularfelder bei jedem Neuzeichnen neu angelegt.
function Feld({ label, children }) {
  return <label className="zp-feld"><span className="form-label">{label}</span>{children}</label>;
}

export default function Zeltplaner() {
  const [baseDefs, setBaseDefs] = useState([]);   // Grundbestand vom Backend (kategorie bestuhlung/technik)
  const [customDefs, setCustomDefs] = useState([]); // eigene Objekte vom Backend (kategorie eigene)
  const [references, setReferences] = useState([]);
  const [statsView, setStatsView] = useState({ pers: 0, sitz: 0, area: 0, pp: null, fill: 0, free: 0 });
  const [warnMsgs, setWarnMsgs] = useState([{ level: 'o', text: 'Keine Auffälligkeiten.' }]);
  const [bomRows, setBomRows] = useState([]);
  const [selInfo, setSelInfo] = useState('Nichts ausgewählt.');
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingDef, setEditingDef] = useState(null); // null = Anlegen, sonst das zu bearbeitende Objekt
  const [saveName, setSaveName] = useState('');
  const [status, setStatus] = useState(null);        // { ok, text }
  const [zelteUI, setZelteUI] = useState([]);         // Kopie von engine.tents für die Steuerelemente
  const [aktivUid, setAktivUid] = useState(null);
  const [anbauTyp, setAnbauTyp] = useState('pagode');
  const [flaechenUI, setFlaechenUI] = useState([]);   // Kopie von engine.flaechen für die Steuerelemente
  const [flAktivUid, setFlAktivUid] = useState(null);
  const [flVorlage, setFlVorlage] = useState('tanz');
  const [selLabel, setSelLabel] = useState('');
  const [selCount, setSelCount] = useState(0);
  const [nummerAb, setNummerAb] = useState(1);
  const labelRef = useRef(null);

  const canvasRef = useRef(null);
  const scrollerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Mutable "Engine"-State wie die globalen Variablen im Original — bewusst NICHT über
  // React state, weil Drag/Zeichnen bei jedem Mausevent laufen muss.
  const engine = useRef({
    tents: [{ uid: 1, type: 'gala', len: 12, x: 0, y: 0, rot: 0, boden: 'keiner' }],
    aktiv: 1,
    objs: [],       // {uid, defSlug, x, y, rot, label?}
    flaechen: [],   // freie Flächen {uid, name, x, y, w, h, boden, rand}
    flAktiv: null,  // uid der gewählten Fläche
    flDrag: null,
    flGriffe: [],   // Reiter und Eck-Griff der Flächen in Bildschirm-Pixeln {uid, art, X, Y, W, H}
    selection: [],  // Teilmenge von objs (per Referenz)
    drag: null,
    tentDrag: null,
    band: null,
    griffe: [],     // Griffleisten in Bildschirm-Pixeln {uid, X, Y, W, H}
    uid: 2,
    CAT: [],        // baseDefs + customDefs, flach
    px: 20, wx: 0, wy: 0, // Maßstab und linke obere Ecke der gezeigten Fläche in Metern
  }).current;

  const melde = (text, ok = true) => setStatus(text ? { ok, text } : null);

  const ladeReferenzen = useCallback(() => fetch('/api/zeltverleih/layouts', { credentials: 'include' })
    .then((r) => (r.ok ? r.json() : []))
    .then(setReferences)
    .catch((err) => console.error('[Zeltplaner] Referenzen laden fehlgeschlagen', err)), []);

  // ---- Katalog + Referenzen laden -----------------------------------------
  useEffect(() => {
    fetch('/api/zeltverleih/objekte', { credentials: 'include' })
      .then((r) => r.json())
      .then((rows) => {
        setBaseDefs(rows.filter((r) => r.kategorie !== 'eigene'));
        setCustomDefs(rows.filter((r) => r.kategorie === 'eigene'));
      })
      .catch((err) => console.error('[Zeltplaner] Katalog laden fehlgeschlagen', err));
    ladeReferenzen();
    syncZelte();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engine.CAT = [...baseDefs, ...customDefs];
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseDefs, customDefs]);

  const defBySlug = useCallback((slug) => engine.CAT.find((c) => c.slug === slug), [engine]);

  function syncZelte() {
    setZelteUI(engine.tents.map((t) => ({ ...t })));
    setAktivUid(engine.aktiv);
  }
  const aktivesZelt = () => engine.tents.find((t) => t.uid === engine.aktiv) || engine.tents[0];
  function syncFlaechen() {
    setFlaechenUI(engine.flaechen.map((f) => ({ ...f })));
    setFlAktivUid(engine.flAktiv);
  }
  // Umriss aller Zelte und Flächen: dort dürfen Objekte stehen (plus 1 m Rand).
  function planUmriss() {
    const U = umriss(engine.tents);
    let x0 = U.x, y0 = U.y, x1 = U.x + U.w, y1 = U.y + U.h;
    engine.flaechen.forEach((f) => {
      x0 = Math.min(x0, f.x); y0 = Math.min(y0, f.y);
      x1 = Math.max(x1, f.x + f.w); y1 = Math.max(y1, f.y + f.h);
    });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // ---- Geometrie-Helfer ---------------------------------------------------
  function dims(o) {
    const c = defBySlug(o.defSlug);
    if (!c) return { w: 0, h: 0 };
    const l = Number(c.laenge), t = Number(c.tiefe);
    return o.rot ? { w: t, h: l } : { w: l, h: t };
  }
  function rect(o) { const d = dims(o); return { x: o.x, y: o.y, w: d.w, h: d.h }; }
  function isSel(o) { return engine.selection.indexOf(o) !== -1; }
  function hit(a, b) {
    const A = dims(a), B = dims(b);
    return a.x < b.x + B.w - 0.01 && a.x + A.w > b.x + 0.01 &&
           a.y < b.y + B.h - 0.01 && a.y + A.h > b.y + 0.01;
  }
  function bbox(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach((o) => {
      const d = dims(o);
      x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y);
      x1 = Math.max(x1, o.x + d.w); y1 = Math.max(y1, o.y + d.h);
    });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  // Objekte, deren Mittelpunkt in diesem Zelt liegt (wandern mit, wenn das Zelt bewegt wird)
  function objsIn(t) {
    const R = zeltRechteck(t);
    return engine.objs.filter((o) => {
      const d = dims(o), cx = o.x + d.w / 2, cy = o.y + d.h / 2;
      return cx > R.x && cx < R.x + R.w && cy > R.y && cy < R.y + R.h;
    });
  }

  // Objekte, deren Mittelpunkt auf der Fläche liegt (wandern mit, wenn die Fläche bewegt oder gedreht wird)
  function objsAuf(f) {
    return engine.objs.filter((o) => {
      const d = dims(o), cx = o.x + d.w / 2, cy = o.y + d.h / 2;
      return cx > f.x && cx < f.x + f.w && cy > f.y && cy < f.y + f.h;
    });
  }
  function flaecheDrehen(uid) {
    const f = engine.flaechen.find((x) => x.uid === uid);
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    objsAuf(f).forEach((o) => {
      const d = dims(o), ox = o.x + d.w / 2, oy = o.y + d.h / 2;
      const nx = cx - (oy - cy), ny = cy + (ox - cx);
      o.x = round2(nx - d.h / 2); o.y = round2(ny - d.w / 2); o.rot = o.rot ? 0 : 1;
    });
    aendereFlaeche(uid, { x: round2(cx - f.h / 2), y: round2(cy - f.w / 2), w: f.h, h: f.w });
  }
  function flaechenIn(t) {
    const R = zeltRechteck(t);
    return engine.flaechen.filter((f) => {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      return cx > R.x && cx < R.x + R.w && cy > R.y && cy < R.y + R.h;
    });
  }

  // ---- Objekt platzieren (Auto-Positionierung im aktiven Zelt) ------------
  function addObj(slug, x, y, rot) {
    const c = defBySlug(slug);
    if (!c) return null;
    const l = Number(c.laenge), t = Number(c.tiefe);

    if (x === undefined) {
      const R = zeltRechteck(aktivesZelt());
      x = R.x + 0.2; y = R.y + 0.2;
      outer:
      for (let yy = R.y + 0.2; yy <= R.y + R.h - t; yy += 0.2) {
        for (let xx = R.x + 0.2; xx <= R.x + R.w - l; xx += 0.2) {
          const probe = { defSlug: slug, x: round2(xx), y: round2(yy), rot: 0 };
          if (!engine.objs.some((o) => hit(o, probe))) { x = probe.x; y = probe.y; break outer; }
        }
      }
    }
    const o = { uid: engine.uid++, defSlug: slug, x, y, rot: rot || 0 };
    engine.objs.push(o);
    engine.selection = [o];
    draw();
    return o;
  }

  // ---- Drehen / Duplizieren / Löschen / Auswahl (wie im Original) --------
  function rotateSel() {
    if (!engine.selection.length) return;
    engine.selection.forEach((o) => {
      const d = dims(o);
      o.x = round2(o.x + (d.w - d.h) / 2);
      o.y = round2(o.y + (d.h - d.w) / 2);
      o.rot = o.rot ? 0 : 1;
    });
    draw();
  }
  function dupSel() {
    if (!engine.selection.length) return;
    const b = bbox(engine.selection);
    const off = b.w + 0.1;
    const copies = engine.selection.map((o) => ({
      uid: engine.uid++, defSlug: o.defSlug, x: round2(o.x + off), y: o.y, rot: o.rot,
      ...(o.label ? { label: o.label } : {}),
    }));
    engine.objs.push(...copies);
    engine.selection = copies;
    draw();
  }
  function delSel() {
    if (!engine.selection.length) return;
    engine.objs = engine.objs.filter((o) => !isSel(o));
    engine.selection = [];
    draw();
  }
  function selectAllFn() { engine.selection = engine.objs.slice(); draw(); }
  function clearSelFn() { engine.selection = []; draw(); }
  function clearAllFn() {
    if ((engine.objs.length || engine.flaechen.length)
      && !window.confirm('Alle Objekte und freien Flächen aus dem Plan entfernen? Die Zelte bleiben stehen.')) return;
    engine.objs = []; engine.selection = [];
    engine.flaechen = []; engine.flAktiv = null;
    syncFlaechen(); draw();
  }

  // ---- Beschriftung und Nummerierung -------------------------------------
  function setzeLabel(text) {
    engine.selection.forEach((o) => {
      if (text.trim()) o.label = text; else delete o.label;
    });
    draw();
  }
  function nummerieren() {
    if (!engine.selection.length) { melde('Erst die Tische auswählen (Rahmen ziehen), dann nummerieren.', false); return; }
    const start = Math.max(0, parseInt(nummerAb, 10) || 1);
    const folge = nummerierFolge(engine.selection.map(rect));
    folge.forEach((idx, n) => { engine.selection[idx].label = String(start + n); });
    setNummerAb(start + folge.length);
    draw();
    melde(`${folge.length} Objekt(e) nummeriert: ${start} bis ${start + folge.length - 1}. Zeilenweise von links oben; einzelne Nummern kannst du danach überschreiben.`);
  }

  // ---- Freie Flächen ------------------------------------------------------
  function flaecheAnlegen() {
    const V = FLAECHEN_VORLAGEN[flVorlage];
    let x, y;
    if (V.aussen) {
      const U = umriss(engine.tents);
      x = U.x; y = round2(U.y + U.h);
    } else {
      const R = zeltRechteck(aktivesZelt());
      x = round2(R.x + Math.max(0, (R.w - V.w) / 2)); y = round2(R.y + Math.max(0, (R.h - V.h) / 2));
    }
    const f = { uid: engine.uid++, name: V.name, x, y, w: V.w, h: V.h, boden: V.boden, rand: V.rand };
    engine.flaechen = [...engine.flaechen, f];
    engine.flAktiv = f.uid;
    syncFlaechen(); draw();
    melde(`${V.name} angelegt. Am Reiter ziehen, an der Ecke unten rechts die Größe ändern.`);
  }
  function aendereFlaeche(uid, aenderung) {
    engine.flaechen = engine.flaechen.map((f) => (f.uid === uid ? { ...f, ...aenderung } : f));
    syncFlaechen(); draw();
  }
  function waehleFlaeche(uid) { engine.flAktiv = uid; syncFlaechen(); draw(); }
  function flaecheEntfernen(uid) {
    engine.flaechen = engine.flaechen.filter((f) => f.uid !== uid);
    if (engine.flAktiv === uid) engine.flAktiv = null;
    syncFlaechen(); draw();
  }
  function bodenFuerAlle(boden) {
    engine.tents = engine.tents.map((t) => ({ ...t, boden }));
    syncZelte(); draw();
  }

  // ---- Tastatur (wie im Original) -----------------------------------------
  useEffect(() => {
    function onKeyDown(e) {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'a') { selectAllFn(); e.preventDefault(); return; }
      if (!engine.selection.length) return;
      if (k === 'r') { rotateSel(); e.preventDefault(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { delSel(); e.preventDefault(); }
      if (k === 'd') { dupSel(); e.preventDefault(); }
      if (e.key === 'Escape') { clearSelFn(); }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Zelte: wählen, Typ, Länge, anbauen, drehen, entfernen -------------
  function waehleZelt(uid) { engine.aktiv = uid; syncZelte(); draw(); }
  function aendereZelt(uid, aenderung) {
    engine.tents = engine.tents.map((t) => (t.uid === uid ? { ...t, ...aenderung } : t));
    syncZelte(); draw();
  }
  function zeltTyp(uid, type) {
    const z = engine.tents.find((t) => t.uid === uid);
    const T = TENTS[type];
    let len = Math.min(Math.max(z.len, T.min), T.recMax);
    len = Math.round(len / T.raster) * T.raster || T.min;
    aendereZelt(uid, { type, len });
  }
  function zeltAnbauen() {
    const neu = { uid: engine.uid++, ...anbauPosition(engine.tents, anbauTyp, aktivesZelt()), boden: aktivesZelt().boden || 'keiner' };
    engine.tents = [...engine.tents, neu];
    engine.aktiv = neu.uid;
    syncZelte(); draw();
    melde(`${TENTS[anbauTyp].label} rechts ans gewählte Zelt angebaut. Am Reiter ziehen, die Kanten rasten ein.`);
  }
  // Zelt um 90° drehen, Mittelpunkt bleibt; Objekte darin drehen mit.
  function zeltDrehen(uid) {
    const z = engine.tents.find((t) => t.uid === uid);
    const R = zeltRechteck(z), cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    objsIn(z).forEach((o) => {
      const d = dims(o), ox = o.x + d.w / 2, oy = o.y + d.h / 2;
      const nx = cx - (oy - cy), ny = cy + (ox - cx);
      o.x = round2(nx - d.h / 2); o.y = round2(ny - d.w / 2); o.rot = o.rot ? 0 : 1;
    });
    const fl = flaechenIn(z);
    engine.flaechen = engine.flaechen.map((f) => {
      if (!fl.includes(f)) return f;
      const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
      const nx = cx - (fy - cy), ny = cy + (fx - cx);
      return { ...f, x: round2(nx - f.h / 2), y: round2(ny - f.w / 2), w: f.h, h: f.w };
    });
    if (fl.length) syncFlaechen();
    aendereZelt(uid, { rot: z.rot ? 0 : 1, x: round2(cx - R.h / 2), y: round2(cy - R.w / 2) });
  }
  function zeltEntfernen(uid) {
    if (engine.tents.length < 2) return;
    const z = engine.tents.find((t) => t.uid === uid);
    const drin = objsIn(z);
    if (!window.confirm(`${TENTS[z.type].label} ${z.len} m entfernen?${drin.length ? `\n\n${drin.length} Objekt(e) darin werden mit entfernt.` : ''}`)) return;
    engine.objs = engine.objs.filter((o) => !drin.includes(o));
    engine.selection = engine.selection.filter((o) => !drin.includes(o));
    engine.tents = engine.tents.filter((t) => t.uid !== uid);
    if (engine.aktiv === uid) engine.aktiv = engine.tents[0].uid;
    syncZelte(); draw();
  }

  // ---- Maus/Pointer-Interaktion -------------------------------------------
  function pt(e) {
    const cv = canvasRef.current;
    const r = cv.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const sx = (e.clientX - r.left) * (cv.width / dpr / r.width);
    const sy = (e.clientY - r.top) * (cv.height / dpr / r.height);
    return { sx, sy, x: (sx - PAD) / engine.px + engine.wx, y: (sy - PAD) / engine.px + engine.wy };
  }
  function at(p) {
    for (let i = engine.objs.length - 1; i >= 0; i--) {
      const o = engine.objs[i], d = dims(o);
      if (p.x >= o.x && p.x <= o.x + d.w && p.y >= o.y && p.y <= o.y + d.h) return o;
    }
    return null;
  }
  function griffAt(p) {
    for (let i = engine.griffe.length - 1; i >= 0; i--) {
      const g = engine.griffe[i];
      if (p.sx >= g.X && p.sx <= g.X + g.W && p.sy >= g.Y && p.sy <= g.Y + g.H) return g.uid;
    }
    return null;
  }
  function flGriffAt(p) {
    // Eck-Griffe zuerst, sie liegen auf der Fläche
    const liste = [...engine.flGriffe].sort((a, b) => (a.art === 'ecke' ? -1 : 0) - (b.art === 'ecke' ? -1 : 0));
    return liste.find((g) => p.sx >= g.X && p.sx <= g.X + g.W && p.sy >= g.Y && p.sy <= g.Y + g.H) || null;
  }
  function zeltAt(p) {
    for (let i = engine.tents.length - 1; i >= 0; i--) {
      const R = zeltRechteck(engine.tents[i]);
      if (p.x >= R.x && p.x <= R.x + R.w && p.y >= R.y && p.y <= R.y + R.h) return engine.tents[i].uid;
    }
    return null;
  }

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;

    function onPointerDown(e) {
      const p = pt(e);
      const griff = griffAt(p);
      if (griff !== null) {
        const z = engine.tents.find((t) => t.uid === griff);
        engine.aktiv = griff;
        engine.tentDrag = { uid: griff, ox: p.x, oy: p.y, x: z.x, y: z.y,
          objs: [...objsIn(z), ...flaechenIn(z)].map((o) => ({ o, x: o.x, y: o.y })) };
        cv.setPointerCapture(e.pointerId);
        cv.style.cursor = 'grabbing';
        syncZelte(); draw();
        return;
      }
      const flg = flGriffAt(p);
      if (flg) {
        const f = engine.flaechen.find((x) => x.uid === flg.uid);
        engine.flAktiv = f.uid;
        engine.flDrag = { uid: f.uid, art: flg.art, ox: p.x, oy: p.y, x: f.x, y: f.y, w: f.w, h: f.h,
          objs: flg.art === 'reiter' ? objsAuf(f).map((o) => ({ o, x: o.x, y: o.y })) : [] };
        cv.setPointerCapture(e.pointerId);
        cv.style.cursor = flg.art === 'ecke' ? 'nwse-resize' : 'grabbing';
        syncFlaechen(); draw();
        return;
      }
      const found = at(p), addMode = e.shiftKey || e.ctrlKey || e.metaKey;
      if (found) {
        if (addMode) {
          const i = engine.selection.indexOf(found);
          if (i === -1) engine.selection.push(found); else engine.selection.splice(i, 1);
        } else if (!isSel(found)) {
          engine.selection = [found];
        }
        if (isSel(found)) {
          engine.drag = { ox: p.x, oy: p.y, start: engine.selection.map((o) => ({ o, x: o.x, y: o.y })) };
          cv.setPointerCapture(e.pointerId);
          cv.style.cursor = 'grabbing';
        }
      } else {
        const z = zeltAt(p);
        if (z !== null && z !== engine.aktiv) { engine.aktiv = z; syncZelte(); }
        if (!addMode) engine.selection = [];
        if (engine.flAktiv !== null) { engine.flAktiv = null; syncFlaechen(); }
        engine.band = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, addMode };
        cv.setPointerCapture(e.pointerId);
      }
      draw();
    }

    function onPointerMove(e) {
      const p = pt(e);
      if (engine.tentDrag) {
        const td = engine.tentDrag;
        let dx = p.x - td.ox, dy = p.y - td.oy;
        if (!e.shiftKey) { dx = Math.round(dx / SNAP) * SNAP; dy = Math.round(dy / SNAP) * SNAP; }
        const z = engine.tents.find((t) => t.uid === td.uid);
        let pos = { x: round2(td.x + dx), y: round2(td.y + dy) };
        if (!e.shiftKey) pos = einrasten({ ...z, ...pos }, engine.tents.filter((t) => t.uid !== td.uid));
        z.x = pos.x; z.y = pos.y;
        const mx = pos.x - td.x, my = pos.y - td.y;
        td.objs.forEach((s) => { s.o.x = round2(s.x + mx); s.o.y = round2(s.y + my); });
        draw();
        return;
      }
      if (engine.flDrag) {
        const fd = engine.flDrag;
        const f = engine.flaechen.find((x) => x.uid === fd.uid);
        let dx = p.x - fd.ox, dy = p.y - fd.oy;
        if (!e.shiftKey) { dx = Math.round(dx / SNAP) * SNAP; dy = Math.round(dy / SNAP) * SNAP; }
        const andere = [...engine.tents.map(zeltRechteck), ...engine.flaechen.filter((x) => x !== f).map(flRect)];
        if (fd.art === 'ecke') {
          f.w = round2(Math.max(FL_MIN, fd.w + dx)); f.h = round2(Math.max(FL_MIN, fd.h + dy));
          if (!e.shiftKey) { // rechte/untere Kante rastet an Zeltkanten ein
            const v = einrastVersatz({ x: f.x + f.w, y: f.y + f.h, w: 0, h: 0 }, andere, 0.3);
            f.w = round2(Math.max(FL_MIN, f.w + v.dx)); f.h = round2(Math.max(FL_MIN, f.h + v.dy));
          }
        } else {
          let pos = { x: round2(fd.x + dx), y: round2(fd.y + dy) };
          if (!e.shiftKey) {
            const v = einrastVersatz({ ...pos, w: f.w, h: f.h }, andere);
            pos = { x: round2(pos.x + v.dx), y: round2(pos.y + v.dy) };
          }
          f.x = pos.x; f.y = pos.y;
          const mx = pos.x - fd.x, my = pos.y - fd.y;
          fd.objs.forEach((s) => { s.o.x = round2(s.x + mx); s.o.y = round2(s.y + my); });
        }
        draw();
        return;
      }
      if (engine.band) { engine.band.x1 = p.x; engine.band.y1 = p.y; draw(); return; }
      if (!engine.drag) {
        const flg = flGriffAt(p);
        cv.style.cursor = flg ? (flg.art === 'ecke' ? 'nwse-resize' : 'move') : griffAt(p) !== null ? 'move' : 'grab';
        return;
      }
      let dx = p.x - engine.drag.ox, dy = p.y - engine.drag.oy;
      if (!e.shiftKey) { dx = Math.round(dx / SNAP) * SNAP; dy = Math.round(dy / SNAP) * SNAP; }
      const b = bboxStart(engine.drag.start);
      const U = planUmriss();
      dx = Math.max(U.x - 1 - b.x, Math.min(dx, U.x + U.w + 1 - (b.x + b.w)));
      dy = Math.max(U.y - 1 - b.y, Math.min(dy, U.y + U.h + 1 - (b.y + b.h)));
      engine.drag.start.forEach((s) => { s.o.x = round2(s.x + dx); s.o.y = round2(s.y + dy); });
      draw();
    }

    function onPointerUp() {
      if (engine.tentDrag) { engine.tentDrag = null; syncZelte(); syncFlaechen(); }
      if (engine.flDrag) { engine.flDrag = null; syncFlaechen(); }
      if (engine.band) {
        const band = engine.band;
        const x0 = Math.min(band.x0, band.x1), x1 = Math.max(band.x0, band.x1);
        const y0 = Math.min(band.y0, band.y1), y1 = Math.max(band.y0, band.y1);
        if (Math.abs(x1 - x0) > 0.15 || Math.abs(y1 - y0) > 0.15) {
          const inside = engine.objs.filter((o) => {
            const d = dims(o);
            return o.x < x1 && o.x + d.w > x0 && o.y < y1 && o.y + d.h > y0;
          });
          engine.selection = band.addMode
            ? engine.selection.concat(inside.filter((o) => !isSel(o)))
            : inside;
        }
        engine.band = null;
      }
      engine.drag = null;
      cv.style.cursor = 'grab';
      draw();
    }

    function bboxStart(start) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      start.forEach((s) => {
        const d = dims(s.o);
        x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y);
        x1 = Math.max(x1, s.x + d.w); y1 = Math.max(y1, s.y + d.h);
      });
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }

    // Doppelklick auf ein Objekt: direkt beschriften
    function onDblClick(e) {
      const found = at(pt(e));
      if (!found) return;
      engine.selection = [found];
      draw();
      setTimeout(() => { labelRef.current?.focus(); labelRef.current?.select(); }, 0);
    }

    cv.addEventListener('pointerdown', onPointerDown);
    cv.addEventListener('pointermove', onPointerMove);
    cv.addEventListener('pointerup', onPointerUp);
    cv.addEventListener('dblclick', onDblClick);
    return () => {
      cv.removeEventListener('pointerdown', onPointerDown);
      cv.removeEventListener('pointermove', onPointerMove);
      cv.removeEventListener('pointerup', onPointerUp);
      cv.removeEventListener('dblclick', onDblClick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseDefs, customDefs]);

  // ---- Zeichnen ------------------------------------------------------------
  function draw(opt = {}) {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const F = opt.hell ? HELL : farben(cv);
    const dpr = window.devicePixelRatio || 1;

    // Gezeigte Fläche: alle Zelte, plus Objekte, die herausragen (damit man sie findet)
    const U = planUmriss();
    let wx0 = U.x, wy0 = U.y, wx1 = U.x + U.w, wy1 = U.y + U.h;
    engine.objs.forEach((o) => {
      const d = dims(o);
      wx0 = Math.min(wx0, o.x); wy0 = Math.min(wy0, o.y);
      wx1 = Math.max(wx1, o.x + d.w); wy1 = Math.max(wy1, o.y + d.h);
    });
    const ww = Math.max(wx1 - wx0, 1), wh = Math.max(wy1 - wy0, 1);

    const availW = Math.max(320, (scrollerRef.current && scrollerRef.current.clientWidth) || 760);
    // EIN gemeinsamer Maßstab PX für X und Y — nie unabhängig setzen (Fallstrick Seite 189).
    const px = Math.max(6, Math.min((availW - 2 * PAD) / ww, (640 - 2 * PAD) / wh, 60));
    engine.px = px; engine.wx = wx0; engine.wy = wy0;
    const X = (x) => PAD + (x - wx0) * px;
    const Y = (y) => PAD + (y - wy0) * px;

    const w = Math.round(ww * px + 2 * PAD);
    const h = Math.round(wh * px + 2 * PAD);

    // Fallstrick: CSS-Größe UND Attribut-Größe IMMER gemeinsam setzen.
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (opt.hell) { ctx.fillStyle = HELL.bg; ctx.fillRect(0, 0, w, h); }

    // Böden: erst die Zelte, dann die freien Flächen darüber
    engine.tents.forEach((z) => {
      const R = zeltRechteck(z);
      zeichneBoden(ctx, z.boden, X(R.x), Y(R.y), R.w * px, R.h * px, px, !!z.rot);
    });
    engine.flaechen.forEach((f) => zeichneBoden(ctx, f.boden, X(f.x), Y(f.y), f.w * px, f.h * px, px, false));

    // Zelte: 1-m-Raster, Abschnitte, Hülle
    engine.tents.forEach((z) => {
      const T = TENTS[z.type], R = zeltRechteck(z);
      ctx.globalAlpha = BOEDEN[z.boden]?.farbe ? 0.35 : 1; // auf Boden nur noch angedeutet
      ctx.strokeStyle = F.raster; ctx.lineWidth = 1;
      for (let x = 0; x <= R.w + 0.001; x++) { ctx.beginPath(); ctx.moveTo(X(R.x + x), Y(R.y)); ctx.lineTo(X(R.x + x), Y(R.y + R.h)); ctx.stroke(); }
      for (let y = 0; y <= R.h + 0.001; y++) { ctx.beginPath(); ctx.moveTo(X(R.x), Y(R.y + y)); ctx.lineTo(X(R.x + R.w), Y(R.y + y)); ctx.stroke(); }
      ctx.strokeStyle = F.border; ctx.setLineDash([5, 4]);
      for (let s = T.raster; s < z.len - 0.001; s += T.raster) {
        ctx.beginPath();
        if (z.rot) { ctx.moveTo(X(R.x), Y(R.y + s)); ctx.lineTo(X(R.x + R.w), Y(R.y + s)); }
        else { ctx.moveTo(X(R.x + s), Y(R.y)); ctx.lineTo(X(R.x + s), Y(R.y + R.h)); }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    });

    // Freie Flächen: Rand (gestrichelt oder durchgezogen); Reiter kommen nach den Objekten
    engine.flaechen.forEach((f) => {
      const gewaehlt = !opt.hell && f.uid === engine.flAktiv;
      // Rand dunkel, wenn die Fläche selbst oder das Zelt darunter einen Boden hat (sonst auf Holz unsichtbar)
      const aufBoden = BOEDEN[f.boden]?.farbe || engine.tents.some((z) => BOEDEN[z.boden]?.farbe && flaechenIn(z).includes(f));
      ctx.strokeStyle = gewaehlt ? F.r : (aufBoden ? 'rgba(40,30,20,0.7)' : F.text2);
      ctx.lineWidth = gewaehlt ? 2 : 1.5;
      ctx.setLineDash(f.rand === 'gestrichelt' ? [6, 4] : []);
      ctx.strokeRect(X(f.x), Y(f.y), f.w * px, f.h * px);
      ctx.setLineDash([]);
    });

    engine.tents.forEach((z) => {
      const R = zeltRechteck(z);
      const aktiv = !opt.hell && z.uid === engine.aktiv && engine.tents.length > 1;
      ctx.strokeStyle = aktiv ? F.r : F.text1; ctx.lineWidth = 2.5;
      ctx.strokeRect(X(R.x), Y(R.y), R.w * px, R.h * px);
    });

    // Maßstabsbalken "1 m" — Dauerkontrolle gegen den Verzerrungs-Bug, nicht wegoptimieren
    const by = Y(wy1) + 16;
    ctx.strokeStyle = F.text1; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(PAD, by); ctx.lineTo(PAD + px, by);
    ctx.moveTo(PAD, by - 4); ctx.lineTo(PAD, by + 4);
    ctx.moveTo(PAD + px, by - 4); ctx.lineTo(PAD + px, by + 4);
    ctx.stroke();
    ctx.fillStyle = F.text2; ctx.font = '12px system-ui'; ctx.textAlign = 'left'; ctx.fillText('1 m', PAD + px + 6, by + 4);

    // Objekte
    const stellflaeche = [...engine.tents.map(zeltRechteck), ...engine.flaechen.map(flRect)];
    engine.objs.forEach((o) => {
      const c = defBySlug(o.defSlug);
      if (!c) return;
      const d = dims(o);
      const OX = X(o.x), OY = Y(o.y), W = d.w * px, H = d.h * px;
      const out = !innerhalb(rect(o), stellflaeche);
      const ov = engine.objs.some((p2) => p2 !== o && hit(o, p2));

      ctx.fillStyle = c.farbe + '33'; ctx.fillRect(OX, OY, W, H);
      ctx.strokeStyle = (out || ov) ? F.warn : c.farbe + '88';
      ctx.lineWidth = (out || ov) ? 2 : 1;
      ctx.setLineDash((out || ov) ? [] : [3, 3]); ctx.strokeRect(OX, OY, W, H); ctx.setLineDash([]);

      ctx.fillStyle = c.farbe;
      if (c.kern_d) {
        ctx.beginPath(); ctx.arc(OX + W / 2, OY + H / 2, (Number(c.kern_d) / 2) * px, 0, Math.PI * 2); ctx.fill();
      } else if (c.kern_laenge && c.kern_tiefe) {
        const cw = (o.rot ? Number(c.kern_tiefe) : Number(c.kern_laenge)) * px;
        const ch = (o.rot ? Number(c.kern_laenge) : Number(c.kern_tiefe)) * px;
        ctx.fillRect(OX + (W - cw) / 2, OY + (H - ch) / 2, cw, ch);
      } else {
        ctx.fillRect(OX + 2, OY + 2, Math.max(1, W - 4), Math.max(1, H - 4));
      }
      if (isSel(o)) {
        ctx.strokeStyle = F.text1; ctx.lineWidth = 2; ctx.strokeRect(OX - 2, OY - 2, W + 4, H + 4);
      }
      if (o.label && px > 7) {
        beschrifte(ctx, o.label, OX + W / 2, OY + H / 2, W, H, schriftAuf(c.farbe));
      } else if (c.personen > 0 && px > 18) {
        ctx.fillStyle = schriftAuf(c.farbe); ctx.font = 'bold 10px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(c.personen, OX + W / 2, OY + H / 2 + 3.5);
      }
    });

    // Reiter der Flächen (Name, Maß, m²) und Eck-Griff: über den Objekten, damit man sie immer greifen kann
    engine.flGriffe = [];
    engine.flaechen.forEach((f) => {
      const FX = X(f.x), FY = Y(f.y), FW = f.w * px, FH = f.h * px;
      const gewaehlt = !opt.hell && f.uid === engine.flAktiv;
      ctx.font = '600 12px system-ui';
      const name = f.name || 'Fläche';
      const qm = `${m2(round2(f.w * f.h))} m²`;
      const platz = FW - 14;
      const text = [`${name} · ${m2(f.w)} × ${m2(f.h)} m · ${qm}`, `${name} · ${qm}`, name]
        .find((t) => ctx.measureText(t).width <= platz) || name;
      const TW = Math.min(ctx.measureText(text).width + 12, Math.max(30, FW - 2));
      ctx.fillStyle = gewaehlt ? F.r : (opt.hell ? '#ffffffdd' : F.bg + 'dd');
      ctx.fillRect(FX + 1, FY + 1, TW, FL_H);
      ctx.save(); ctx.beginPath(); ctx.rect(FX + 1, FY + 1, TW - 2, FL_H); ctx.clip();
      ctx.fillStyle = gewaehlt ? '#fff' : (opt.hell ? HELL.text1 : F.text1);
      ctx.textAlign = 'left'; ctx.fillText(text, FX + 7, FY + 15);
      ctx.restore();
      engine.flGriffe.push({ uid: f.uid, art: 'reiter', X: FX + 1, Y: FY + 1, W: TW, H: FL_H });
      if (gewaehlt) {
        ctx.fillStyle = F.r;
        ctx.fillRect(FX + FW - ECKE, FY + FH - ECKE, ECKE, ECKE);
        engine.flGriffe.push({ uid: f.uid, art: 'ecke', X: FX + FW - ECKE - 3, Y: FY + FH - ECKE - 3, W: ECKE + 6, H: ECKE + 6 });
      }
    });

    // Griffleisten: Name und Maß jedes Zelts als Reiter über der oberen Kante, zum Ziehen
    engine.griffe = [];
    engine.tents.forEach((z) => {
      const T = TENTS[z.type], R = zeltRechteck(z);
      ctx.font = '600 12px system-ui';
      const platz = R.w * px - (opt.hell ? 14 : 30);
      let text = `${T.label.replace(' (Reihe)', '')} · ${z.len} × ${T.w} m`;
      if (ctx.measureText(text).width > platz) text = `${z.len} × ${T.w} m`; // schmale Zelte: nur das Maß
      const GW = Math.min(ctx.measureText(text).width + (opt.hell ? 14 : 30), Math.max(40, R.w * px - 4));
      const GX = X(R.x), GY = Y(R.y) - GRIFF_H; // Reiter über der Kante, verdeckt keine Objekte
      const aktiv = z.uid === engine.aktiv && engine.tents.length > 1 && !opt.hell;
      ctx.fillStyle = aktiv ? F.r : F.text1;
      ctx.fillRect(GX, GY, GW, GRIFF_H);
      ctx.fillStyle = opt.hell || aktiv ? '#fff' : F.bg;
      ctx.textAlign = 'left';
      ctx.save(); ctx.beginPath(); ctx.rect(GX, GY, GW - 4, GRIFF_H); ctx.clip();
      if (!opt.hell) { // Griffpunkte als Hinweis aufs Ziehen
        for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) ctx.fillRect(GX + 6 + j * 4, GY + 6 + i * 4, 2, 2);
      }
      ctx.fillText(text, GX + (opt.hell ? 7 : 20), GY + 15);
      ctx.restore();
      engine.griffe.push({ uid: z.uid, X: GX, Y: GY, W: GW, H: GRIFF_H });
    });

    // Auswahlrahmen der Gruppe
    if (engine.selection.length > 1) {
      const b = bbox(engine.selection);
      ctx.strokeStyle = F.text1; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
      ctx.strokeRect(X(b.x) - 5, Y(b.y) - 5, b.w * px + 10, b.h * px + 10);
      ctx.setLineDash([]);
    }
    // Gummiband
    if (engine.band) {
      const band = engine.band;
      const x = Math.min(band.x0, band.x1), y = Math.min(band.y0, band.y1);
      ctx.strokeStyle = F.r; ctx.fillStyle = F.r + '1a'; ctx.lineWidth = 1;
      ctx.fillRect(X(x), Y(y), Math.abs(band.x1 - band.x0) * px, Math.abs(band.y1 - band.y0) * px);
      ctx.strokeRect(X(x), Y(y), Math.abs(band.x1 - band.x0) * px, Math.abs(band.y1 - band.y0) * px);
    }

    if (!opt.hell) updateStatsUI();
  }

  // resize-Listener und Wechsel hell/dunkel: neu zeichnen, beim Unmount abräumen (Fallstrick).
  useEffect(() => {
    function onResize() { draw(); }
    window.addEventListener('resize', onResize);
    const mo = new MutationObserver(() => draw());
    const root = document.getElementById('root') || document.body;
    mo.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => { window.removeEventListener('resize', onResize); mo.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Auswertung (Formeln aus zeltplaner.html, Fläche jetzt über alle Zelte) ----
  function updateStatsUI() {
    const zelte = engine.tents;
    const area = vereinigungsflaeche(zelte.map(zeltRechteck));
    let pers = 0, sit = 0, used = 0;
    const warn = zeltHinweise(zelte);
    const bom = {};

    engine.objs.forEach((o) => {
      const c = defBySlug(o.defSlug);
      if (!c) return;
      const d = dims(o);
      if (c.personen !== null && c.personen !== undefined) pers += Number(c.personen);
      if (c.sitzplatz && c.personen !== null && c.personen !== undefined) sit += Number(c.personen);
      used += d.w * d.h;
      bom[c.name] = (bom[c.name] || 0) + 1;
    });

    const stellflaeche = [...zelte.map(zeltRechteck), ...engine.flaechen.map(flRect)];
    const outCnt = engine.objs.filter((o) => defBySlug(o.defSlug) && !innerhalb(rect(o), stellflaeche)).length;
    if (outCnt) warn.push({ level: 'w', text: `${outCnt} Objekt(e) ragen aus Zelt und Flächen.` });
    const ovCnt = engine.objs.filter((o) => engine.objs.some((p2) => p2 !== o && hit(o, p2))).length;
    if (ovCnt) warn.push({ level: 'w', text: `${ovCnt} Objekt(e) überlappen sich.` });
    if (area && used / area > 0.55) warn.push({ level: 'w', text: 'Belegung über 55 % – Gänge und Servicewege werden knapp.' });
    if (sit) {
      const pp = area / sit;
      if (pp < 0.8) warn.push({ level: 'w', text: `${pp.toFixed(2)} m²/Sitzplatz – unter dem Richtwert 0,8 für Bierzeltgarnituren.` });
      else warn.push({ level: 'o', text: `${pp.toFixed(2)} m²/Sitzplatz – im plausiblen Bereich.` });
    }
    if (pers > sit) warn.push({ level: 'o', text: `${pers - sit} zusätzliche Stehplätze (Stehtische).` });
    if (!warn.length) warn.push({ level: 'o', text: 'Keine Auffälligkeiten.' });

    setStatsView({
      pers, sitz: sit, area: area.toFixed(0),
      pp: sit ? (area / sit).toFixed(2) : null,
      fill: area ? Math.round((used / area) * 100) : 0,
      free: (area - used).toFixed(1),
    });
    setWarnMsgs(warn);
    setBomRows([
      ...Object.entries(bom).map(([name, n]) => [name, `${n}×`]),
      ...bodenMengen(zelte, engine.flaechen).map((b) => [`Boden: ${b.label}`, `${m2(b.m2)} m²`]),
    ]);
    const labels = [...new Set(engine.selection.map((o) => o.label || ''))];
    setSelCount(engine.selection.length);
    setSelLabel(labels.length === 1 ? labels[0] : '');
    setSelInfo(
      engine.selection.length
        ? `${engine.selection.length}${engine.selection.length === 1 ? ' Objekt ausgewählt' : ' Objekte ausgewählt – werden gemeinsam verschoben, gedreht, dupliziert und gelöscht'}`
        : 'Nichts ausgewählt.'
    );
  }

  // ---- Export / Speichern / Laden -----------------------------------------
  const dateiname = () => `zeltplan_${engine.tents.map((t) => `${t.type}${t.len}`).join('+')}`;

  function exportPng() {
    draw({ hell: true }); // fürs Bild immer helle Farben auf Weiß
    const a = document.createElement('a');
    a.download = `${dateiname()}.png`;
    a.href = canvasRef.current.toDataURL('image/png');
    a.click();
    draw();
  }

  function payload() {
    const usedSlugs = [...new Set(engine.objs.map((o) => o.defSlug))];
    const tents = engine.tents.map(({ type, len, x, y, rot, boden }) => ({ type, len, x, y, rot, boden: bodenArt(boden) }));
    return {
      tent: { type: tents[0].type, len: tents[0].len }, // erstes Zelt, für ältere Stände
      tents,
      objs: engine.objs.map((o) => ({ defSlug: o.defSlug, x: o.x, y: o.y, rot: o.rot, ...(o.label ? { label: o.label } : {}) })),
      flaechen: engine.flaechen.map(({ name, x, y, w, h, boden, rand }) => ({ name, x, y, w, h, boden, rand })),
      defs: customDefs.filter((c) => usedSlugs.includes(c.slug)),
    };
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(payload(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${dateiname()}.json`;
    a.click();
  }

  function loadJsonFile(e) {
    // Liest eine lokal gespeicherte .json wieder ein, inkl. mitgelieferter eigener Objektdefinitionen.
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(r.result);
        if (!d.tent || !Array.isArray(d.objs)) throw new Error('Format');
        applyPayload(null, zelteAusDaten(d, d.tent.type, d.tent.len), d.objs, d.defs, d.flaechen);
      } catch (err) {
        console.error('[Zeltplaner] JSON laden fehlgeschlagen', err);
        melde('Datei konnte nicht gelesen werden.', false);
      }
    };
    r.readAsText(f);
    e.target.value = '';
  }

  async function saveAsReference() {
    if (!engine.objs.length && !engine.flaechen.length) { melde('Der Plan ist leer – es gibt nichts zu speichern.', false); return; }
    if (!saveName.trim()) { melde('Bitte einen Namen eingeben.', false); return; }
    try {
      const p = payload();
      const res = await fetch('/api/zeltverleih/layouts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: saveName.trim(), tent_type: p.tent.type, tent_len: p.tent.len, data: { tents: p.tents, objs: p.objs, flaechen: p.flaechen, defs: p.defs } }),
      });
      if (!res.ok) throw new Error(await res.text());
      melde(`„${saveName.trim()}“ gespeichert.`);
      setSaveName('');
      ladeReferenzen();
    } catch (err) {
      console.error('[Zeltplaner] Speichern fehlgeschlagen', err);
      melde('Speichern fehlgeschlagen.', false);
    }
  }

  async function loescheReferenz(r) {
    if (!window.confirm(`Referenz „${r.name}“ löschen?\n\nSie verschwindet für alle mit Zeltplaner.`)) return;
    try {
      const res = await fetch(`/api/zeltverleih/layouts/${r.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Löschen fehlgeschlagen.');
      }
      melde(`„${r.name}“ gelöscht.`);
      ladeReferenzen();
    } catch (err) {
      melde(err.message, false);
    }
  }

  function applyPayload(name, tents, objs, defs, flaechen) {
    // Eigene Objektdefinitionen aus dem Layout ergänzen, falls lokal noch unbekannt
    // (Referenz lädt auch nach Löschen des Objekts noch).
    setCustomDefs((prev) => {
      const known = new Set(prev.map((d) => d.slug));
      const merged = [...prev];
      (defs || []).forEach((d) => { if (!known.has(d.slug)) merged.push(d); });
      return merged;
    });

    engine.tents = tents.map((t) => ({ uid: engine.uid++, ...t }));
    engine.aktiv = engine.tents[0].uid;

    const knownSlugs = new Set(engine.CAT.map((c) => c.slug).concat((defs || []).map((d) => d.slug)));
    const missing = (objs || []).filter((o) => !knownSlugs.has(o.defSlug)).length;
    engine.objs = (objs || [])
      .filter((o) => knownSlugs.has(o.defSlug))
      .map((o) => ({
        uid: engine.uid++, defSlug: o.defSlug, x: o.x, y: o.y, rot: o.rot || 0,
        ...(typeof o.label === 'string' && o.label.trim() ? { label: o.label } : {}),
      }));
    engine.selection = [];
    engine.flaechen = flaechenAusDaten(flaechen).map((f) => ({ uid: engine.uid++, ...f }));
    engine.flAktiv = null;
    syncZelte(); syncFlaechen();
    draw();
    if (missing) melde(`${missing} Objekt(e) konnten nicht geladen werden – zugehörige Objektdefinition fehlt.`, false);
    else melde(name ? `Layout „${name}“ geladen.` : 'Layout geladen.');
  }

  async function loadLayout(id) {
    try {
      const res = await fetch(`/api/zeltverleih/layouts/${id}`, { credentials: 'include' });
      if (!res.ok) throw new Error(await res.text());
      const layout = await res.json();
      applyPayload(layout.name, zelteAusDaten(layout.data, layout.tent_type, layout.tent_len), layout.data.objs, layout.data.defs, layout.data.flaechen);
    } catch (err) {
      console.error('[Zeltplaner] Laden fehlgeschlagen', err);
      melde('Laden fehlgeschlagen.', false);
    }
  }

  // Ersetzt in Kategorie eine Definition per Slug, ODER entfernt sie, falls sie in eine
  // andere Kategorie verschoben wurde (Katalog ist nach Kategorie in zwei States getrennt).
  function applyDefUpdate(updated, prevSlug) {
    const inBase = updated.kategorie !== 'eigene';
    setBaseDefs((prev) => {
      const rest = prev.filter((d) => d.slug !== prevSlug);
      return inBase ? [...rest, updated] : rest;
    });
    setCustomDefs((prev) => {
      const rest = prev.filter((d) => d.slug !== prevSlug);
      return !inBase ? [...rest, updated] : rest;
    });
  }

  async function submitObjectForm(e) {
    e.preventDefault();
    const form = e.target;
    const name = form.name.value.trim();
    const kategorie = form.kategorie.value;
    const laenge = parseFloat(form.laenge.value);
    const tiefe = parseFloat(form.tiefe.value);
    const personenRaw = form.personen.value;
    const personen = personenRaw === '' ? 0 : parseInt(personenRaw, 10); // 0 ist gültig, nicht "kein Wert"
    const sitzplatz = form.sitzplatz.checked;
    const rund = form.rund.checked;
    const farbe = form.farbe.value || '#3f6f8f';
    const kernDRaw = form.kern_d.value;
    const kernLRaw = form.kern_laenge.value;
    const kernTRaw = form.kern_tiefe.value;
    const kern_d = kernDRaw === '' ? null : parseFloat(kernDRaw);
    const kern_laenge = kernLRaw === '' ? null : parseFloat(kernLRaw);
    const kern_tiefe = kernTRaw === '' ? null : parseFloat(kernTRaw);

    if (!name) { melde('Bitte eine Bezeichnung eingeben.', false); return; }
    if (!(laenge > 0) || !(tiefe > 0)) { melde('Länge und Tiefe müssen größer als 0 sein.', false); return; }

    const body = { name, kategorie, laenge, tiefe, personen, sitzplatz, rund, farbe, kern_d, kern_laenge, kern_tiefe };

    try {
      if (editingDef) {
        const res = await fetch(`/api/zeltverleih/objekte/${editingDef.id}`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(await res.text());
        const saved = await res.json();
        const updated = {
          ...editingDef, name, kategorie, laenge, tiefe, personen,
          sitzplatz: !!sitzplatz, rund: !!rund, farbe,
          kern_d: saved.kern_d, kern_laenge: saved.kern_laenge, kern_tiefe: saved.kern_tiefe,
        };
        applyDefUpdate(updated, editingDef.slug);
        melde(`„${name}“ aktualisiert.`);
      } else {
        const slug = `cu_${Date.now().toString(36)}`;
        const res = await fetch('/api/zeltverleih/objekte', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug, ...body }),
        });
        if (!res.ok) throw new Error(await res.text());
        const created = await res.json();
        const newDef = {
          id: created.id, slug, name, kategorie: created.kategorie, laenge, tiefe, personen,
          sitzplatz: !!sitzplatz, rund: !!rund, farbe,
          kern_d: created.kern_d, kern_laenge: created.kern_laenge, kern_tiefe: created.kern_tiefe,
        };
        if (newDef.kategorie === 'eigene') setCustomDefs((prev) => [...prev, newDef]);
        else setBaseDefs((prev) => [...prev, newDef]);
        // sofort platzieren, wie addCustom() im Original
        setTimeout(() => addObj(slug), 0);
        melde(`„${name}“ angelegt.`);
      }
      form.reset();
      setShowAddForm(false);
      setEditingDef(null);
    } catch (err) {
      console.error('[Zeltplaner] Objekt speichern fehlgeschlagen', err);
      melde('Objekt konnte nicht gespeichert werden.', false);
    }
  }

  function startEdit(def) { setEditingDef(def); setShowAddForm(true); }
  function cancelForm() { setShowAddForm(false); setEditingDef(null); }

  async function deleteCustomObject(def) {
    const inUse = engine.objs.some((o) => o.defSlug === def.slug);
    if (inUse && !window.confirm('Dieses Objekt ist im Plan verwendet. Objekt und alle Vorkommen löschen?')) return;
    try {
      await fetch(`/api/zeltverleih/objekte/${def.id}`, { method: 'DELETE', credentials: 'include' });
      if (inUse) {
        engine.objs = engine.objs.filter((o) => o.defSlug !== def.slug);
        engine.selection = engine.selection.filter((o) => o.defSlug !== def.slug);
      }
      setCustomDefs((prev) => prev.filter((c) => c.slug !== def.slug));
      draw();
    } catch (err) {
      console.error('[Zeltplaner] Objekt deaktivieren fehlgeschlagen', err);
      melde('Objekt konnte nicht entfernt werden.', false);
    }
  }

  const grouped = {
    Bestuhlung: baseDefs.filter((d) => d.kategorie === 'bestuhlung'),
    Technik: baseDefs.filter((d) => d.kategorie === 'technik'),
    Eigene: customDefs,
  };
  const aktiv = zelteUI.find((t) => t.uid === aktivUid) || zelteUI[0];
  const flAktiv = flaechenUI.find((f) => f.uid === flAktivUid) || null;
  const bodenOptionen = Object.entries(BOEDEN).map(([key, b]) => <option key={key} value={key}>{b.label}</option>);

  return (
    <div className="zp-root">
      <style>{`
        .zp-root{display:grid;gap:16px}
        .zp-wrap{display:grid;gap:16px;align-items:start;grid-template-columns:300px minmax(0,1fr)}
        .zp-wrap>.zp-rechts{grid-column:1 / -1;display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));align-items:start}
        @media (min-width:1500px){.zp-wrap{grid-template-columns:300px minmax(0,1fr) 300px}.zp-wrap>.zp-rechts{grid-column:auto;grid-template-columns:1fr}}
        @media (max-width:900px){.zp-wrap{grid-template-columns:1fr}}
        .zp-side{display:grid;gap:16px;min-width:0}
        .zp-feld{display:grid;gap:4px;min-width:0}
        .zp-feld .form-label{margin:0}
        .zp-root .form-input,.zp-root .form-select{font-size:14px;padding:7px 10px;background:var(--bg1)}
        .zp-root input[type=range]{width:100%;accent-color:var(--r)}
        .zp-root input[type=color]{width:100%;height:34px;padding:2px;border:1px solid var(--border);border-radius:7px;background:var(--bg1)}
        .zp-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
        .zp-liste{display:grid;gap:6px}
        .zp-itm{display:flex;align-items:center;gap:9px;text-align:left;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg1);color:var(--text1);cursor:pointer;font:inherit;font-size:14px;width:100%;min-width:0}
        .zp-itm:hover{border-color:var(--r)}
        .zp-itm[aria-pressed="true"]{border-color:var(--r);box-shadow:inset 3px 0 0 var(--r)}
        .zp-sw{width:14px;height:14px;border-radius:3px;flex-shrink:0}
        .zp-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .zp-dim{font-size:12px;color:var(--text2);font-variant-numeric:tabular-nums;flex-shrink:0}
        .zp-grp{display:flex;align-items:center;gap:4px;min-width:0}
        .zp-grp .zp-itm,.zp-ref .zp-itm{flex:1;width:auto}
        .zp-catlab{font-family:var(--font-head);font-size:16px;font-weight:600;color:var(--text2);margin:6px 0 0}
        .zp-ico{width:32px;min-width:32px;height:32px;padding:0;justify-content:center;font-size:17px;line-height:1;color:var(--text2);border:1px solid var(--border)}
        .zp-ico:hover{color:var(--r);border-color:var(--r)}
        .zp-scroller{overflow-x:auto}
        .zp-scroller canvas{display:block;cursor:grab;touch-action:none}
        .zp-stats{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--border)}
        .zp-stats .ui-kz{padding:10px 14px;border-left:0;border-bottom:1px solid var(--border)}
        .zp-stats .ui-kz:nth-child(odd){border-right:1px solid var(--border)}
        .zp-stats .ui-kz b{font-size:22px}
        .zp-msgs{display:grid;gap:6px;padding:14px}
        .zp-msg{font-size:14px;padding:7px 10px;border-radius:7px;line-height:1.4}
        .zp-msg.w{background:var(--warn-bg);color:var(--warn-fg)}
        .zp-msg.o{background:var(--ok-bg);color:var(--ok-fg)}
        .zp-ref{display:flex;align-items:center;gap:4px}
        .zp-ref .zp-itm{flex-direction:column;align-items:stretch;gap:2px}
        .zp-ref .ui-table-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      `}</style>

      <Seitenkopf titel="Zeltplaner" text="Bestuhlung im Zelt planen, Zelte anbauen und fertige Pläne als Referenz ablegen." />
      {status && <Meldung msg={status} />}

      <div className="zp-wrap">
        <div className="zp-side">
          <Panel title="Zelte" actions={<span className="ui-table-sub">{zelteUI.length} im Plan</span>}>
            <div className="ui-panel-body" style={{ display: 'grid', gap: 12 }}>
              {zelteUI.length > 1 && (
                <div className="zp-liste" role="group" aria-label="Zelt wählen">
                  {zelteUI.map((t) => (
                    <button key={t.uid} type="button" className="zp-itm" aria-pressed={t.uid === aktivUid} onClick={() => waehleZelt(t.uid)}>
                      <span className="zp-nm">{TENTS[t.type].label}</span>
                      <span className="zp-dim">{t.len} × {TENTS[t.type].w} m{t.rot ? ' · gedreht' : ''}</span>
                    </button>
                  ))}
                </div>
              )}
              {aktiv && (
                <>
                  <Feld label={zelteUI.length > 1 ? 'Gewähltes Zelt' : 'Zelttyp'}>
                    <select className="form-select" value={aktiv.type} onChange={(e) => zeltTyp(aktiv.uid, e.target.value)}>
                      {Object.entries(TENTS).map(([key, t]) => <option key={key} value={key}>{t.label}</option>)}
                    </select>
                  </Feld>
                  <Feld label={`Länge ${aktiv.len} m × ${TENTS[aktiv.type].w} m Breite`}>
                    <input
                      type="range"
                      min={TENTS[aktiv.type].min}
                      max={TENTS[aktiv.type].techMax}
                      step={TENTS[aktiv.type].raster}
                      value={aktiv.len}
                      onChange={(e) => aendereZelt(aktiv.uid, { len: +e.target.value })}
                    />
                  </Feld>
                  <p className="ui-hint">{TENTS[aktiv.type].hint}</p>
                  <Feld label="Boden">
                    <span className="ui-aktionen" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <select className="form-select" value={bodenArt(aktiv.boden)} onChange={(e) => aendereZelt(aktiv.uid, { boden: e.target.value })} style={{ flex: 1, minWidth: 0 }}>
                        {bodenOptionen}
                      </select>
                      {zelteUI.length > 1 && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => bodenFuerAlle(bodenArt(aktiv.boden))} title="Diesen Boden in alle Zelte legen">für alle</button>
                      )}
                    </span>
                  </Feld>
                  <div className="ui-aktionen" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => zeltDrehen(aktiv.uid)}>Zelt drehen</button>
                    {zelteUI.length > 1 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => zeltEntfernen(aktiv.uid)}>Zelt entfernen</button>}
                  </div>
                </>
              )}
              <div style={{ display: 'grid', gap: 6, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <Feld label="Weiteres Zelt anbauen">
                  <span className="ui-aktionen" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <select className="form-select" value={anbauTyp} onChange={(e) => setAnbauTyp(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
                      {Object.entries(TENTS).map(([key, t]) => <option key={key} value={key}>{t.label}</option>)}
                    </select>
                    <button type="button" className="btn btn-primary btn-sm" onClick={zeltAnbauen}>+ Anbauen</button>
                  </span>
                </Feld>
                <p className="ui-hint">Zelte am Reiter mit dem Namen ziehen. Kanten rasten an anderen Zelten ein, mit <b>Shift</b> ohne Einrasten. Objekte und Flächen im Zelt wandern mit.</p>
              </div>
            </div>
          </Panel>

          <Panel title="Flächen" actions={<span className="ui-table-sub">{flaechenUI.length ? `${flaechenUI.length} im Plan` : ''}</span>}>
            <div className="ui-panel-body" style={{ display: 'grid', gap: 12 }}>
              <Feld label="Fläche anlegen">
                <span className="ui-aktionen" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <select className="form-select" value={flVorlage} onChange={(e) => setFlVorlage(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
                    {Object.entries(FLAECHEN_VORLAGEN).map(([key, v]) => <option key={key} value={key}>{v.name}</option>)}
                  </select>
                  <button type="button" className="btn btn-primary btn-sm" onClick={flaecheAnlegen}>+ Anlegen</button>
                </span>
              </Feld>
              {flaechenUI.length > 0 && (
                <div className="zp-liste" role="group" aria-label="Fläche wählen">
                  {flaechenUI.map((f) => (
                    <button key={f.uid} type="button" className="zp-itm" aria-pressed={f.uid === flAktivUid} onClick={() => waehleFlaeche(f.uid)}>
                      <span className="zp-sw" style={{ background: BOEDEN[f.boden]?.farbe || 'transparent', border: '1px dashed var(--text2)' }} />
                      <span className="zp-nm">{f.name || 'Fläche'}</span>
                      <span className="zp-dim">{m2(f.w)} × {m2(f.h)} m</span>
                    </button>
                  ))}
                </div>
              )}
              {flAktiv && (
                <div style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <Feld label="Bezeichnung">
                    <input className="form-input" type="text" value={flAktiv.name} placeholder="z. B. Tanzfläche" onChange={(e) => aendereFlaeche(flAktiv.uid, { name: e.target.value })} />
                  </Feld>
                  <div className="zp-row">
                    <Feld label="Breite (m)">
                      <input className="form-input" type="number" step="0.5" min={FL_MIN} value={flAktiv.w}
                        onChange={(e) => { const v = parseFloat(e.target.value); if (v >= FL_MIN) aendereFlaeche(flAktiv.uid, { w: round2(v) }); }} />
                    </Feld>
                    <Feld label="Tiefe (m)">
                      <input className="form-input" type="number" step="0.5" min={FL_MIN} value={flAktiv.h}
                        onChange={(e) => { const v = parseFloat(e.target.value); if (v >= FL_MIN) aendereFlaeche(flAktiv.uid, { h: round2(v) }); }} />
                    </Feld>
                  </div>
                  <div className="zp-row">
                    <Feld label="Boden">
                      <select className="form-select" value={flAktiv.boden} onChange={(e) => aendereFlaeche(flAktiv.uid, { boden: e.target.value })}>{bodenOptionen}</select>
                    </Feld>
                    <Feld label="Rand">
                      <select className="form-select" value={flAktiv.rand} onChange={(e) => aendereFlaeche(flAktiv.uid, { rand: e.target.value })}>
                        <option value="gestrichelt">gestrichelt</option>
                        <option value="durchgezogen">durchgezogen</option>
                      </select>
                    </Feld>
                  </div>
                  <div className="ui-aktionen" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => flaecheDrehen(flAktiv.uid)}>Drehen</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => flaecheEntfernen(flAktiv.uid)}>Fläche entfernen</button>
                  </div>
                </div>
              )}
              <p className="ui-hint">Flächen am Reiter ziehen, an der roten Ecke unten rechts die Größe ändern; Kanten rasten an Zelten ein, mit <b>Shift</b> frei. Objekte auf der Fläche wandern und drehen mit und gelten als „drin“. Gleicher Boden wird in der Stückliste zusammengezählt.</p>
            </div>
          </Panel>

          <Panel title="Ausstattung">
            <div className="ui-panel-body" style={{ display: 'grid', gap: 6 }}>
              {Object.entries(grouped).map(([cat, items]) => items.length > 0 && (
                <React.Fragment key={cat}>
                  <div className="zp-catlab">{cat}</div>
                  {items.map((c) => (
                    <div className="zp-grp" key={c.slug}>
                      <button type="button" className="zp-itm" onClick={() => addObj(c.slug)}>
                        <span className="zp-sw" style={{ background: c.farbe }} />
                        <span className="zp-nm">{c.name}</span>
                        <span className="zp-dim">{Number(c.laenge).toFixed(2)} × {Number(c.tiefe).toFixed(2)}</span>
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm zp-ico" title="Objekt bearbeiten" aria-label={`${c.name} bearbeiten`} onClick={() => startEdit(c)}>✎</button>
                      {cat === 'Eigene' && (
                        <button type="button" className="btn btn-ghost btn-sm zp-ico" title="Objekt löschen" aria-label={`${c.name} löschen`} onClick={() => deleteCustomObject(c)}>×</button>
                      )}
                    </div>
                  ))}
                </React.Fragment>
              ))}
              <p className="ui-hint" style={{ marginTop: 6 }}>
                Klick = ins gewählte Zelt setzen.<br />
                <b>Ziehen</b> verschiebt · <b>Shift+Klick</b> zur Auswahl hinzufügen ·{' '}
                <b>Rahmen ziehen</b> auf freier Fläche wählt mehrere · <b>Strg+A</b> alle ·{' '}
                <b>R</b> drehen · <b>D</b> duplizieren · <b>Entf</b> löschen · <b>Shift</b> beim Ziehen = ohne Raster ·{' '}
                <b>Doppelklick</b> beschriften
              </p>
            </div>
          </Panel>

          <Panel title={editingDef ? `Objekt bearbeiten: ${editingDef.name}` : 'Objekt anlegen'}>
            <div className="ui-panel-body" style={{ display: 'grid', gap: 10 }}>
              {!showAddForm ? (
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddForm(true)}>+ Objekt anlegen</button>
              ) : (
                <form onSubmit={submitObjectForm} key={editingDef ? editingDef.id : 'new'} style={{ display: 'grid', gap: 10 }}>
                  <Feld label="Bezeichnung"><input className="form-input" name="name" type="text" placeholder="z. B. Cocktailbar" defaultValue={editingDef?.name || ''} required /></Feld>
                  <Feld label="Kategorie">
                    <select className="form-select" name="kategorie" defaultValue={editingDef?.kategorie || 'eigene'}>
                      <option value="bestuhlung">Bestuhlung</option>
                      <option value="technik">Technik</option>
                      <option value="eigene">Eigene</option>
                    </select>
                  </Feld>
                  <div className="zp-row">
                    <Feld label="Länge (m)"><input className="form-input" name="laenge" type="number" defaultValue={editingDef?.laenge ?? '2.00'} step="0.05" min="0.2" /></Feld>
                    <Feld label="Tiefe (m)"><input className="form-input" name="tiefe" type="number" defaultValue={editingDef?.tiefe ?? '1.00'} step="0.05" min="0.2" /></Feld>
                  </div>
                  <div className="zp-row">
                    <Feld label="Personen"><input className="form-input" name="personen" type="number" defaultValue={editingDef?.personen ?? '0'} step="1" min="0" /></Feld>
                    <Feld label="Farbe"><input name="farbe" type="color" defaultValue={editingDef?.farbe || '#3f6f8f'} /></Feld>
                  </div>
                  <label className="ui-check" style={{ fontSize: 14 }}><input name="sitzplatz" type="checkbox" defaultChecked={!!editingDef?.sitzplatz} /> zählt als Sitzplätze</label>
                  <label className="ui-check" style={{ fontSize: 14 }}><input name="rund" type="checkbox" defaultChecked={!!editingDef?.rund} /> runde Darstellung</label>
                  <Feld label="Kern-Ø, rund (m)"><input className="form-input" name="kern_d" type="number" defaultValue={editingDef?.kern_d ?? ''} step="0.05" min="0" placeholder="leer = automatisch" /></Feld>
                  <div className="zp-row">
                    <Feld label="Kern-Länge, eckig (m)"><input className="form-input" name="kern_laenge" type="number" defaultValue={editingDef?.kern_laenge ?? ''} step="0.05" min="0" placeholder="leer = kein Kern" /></Feld>
                    <Feld label="Kern-Tiefe, eckig (m)"><input className="form-input" name="kern_tiefe" type="number" defaultValue={editingDef?.kern_tiefe ?? ''} step="0.05" min="0" placeholder="leer = kein Kern" /></Feld>
                  </div>
                  <p className="ui-hint">
                    Kernform = die innere Fläche, die im Objekt gezeichnet wird (z. B. echte Tischplatte).
                    Bei „runde Darstellung“ zählt nur Kern-Ø (leer = automatisch 80&nbsp;% der kleineren Seite),
                    sonst Kern-Länge/-Tiefe (leer = einfaches Inset ohne eigene Kernform).
                  </p>
                  <div className="ui-aktionen">
                    <button type="submit" className="btn btn-primary">{editingDef ? 'Änderungen speichern' : 'Objekt anlegen'}</button>
                    <button type="button" className="btn btn-secondary" onClick={cancelForm}>Abbrechen</button>
                  </div>
                </form>
              )}
              <p className="ui-hint">Änderungen werden im Portal gespeichert und sind für alle mit Zeltplaner sichtbar, auch bei den Grundobjekten.</p>
            </div>
          </Panel>
        </div>

        <Panel>
          <div className="ui-panel-body">
            <div className="zp-scroller" ref={scrollerRef}>
              <canvas ref={canvasRef} aria-label="Zeltplan" />
            </div>
          </div>
          <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', gap: 6 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={rotateSel}>Drehen (R)</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={dupSel}>Duplizieren (D)</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={delSel}>Löschen (Entf)</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={selectAllFn}>Alle wählen</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={clearSelFn}>Auswahl aufheben</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearAllFn}>Plan leeren</button>
            <span className="ui-table-sub" role="status" style={{ marginLeft: 'auto' }}>{selInfo}</span>
          </div>
          <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', gap: 6 }}>
            <input
              ref={labelRef}
              className="form-input"
              aria-label="Beschriftung der Auswahl"
              placeholder={selCount ? (selCount > 1 ? 'Beschriftung für alle gewählten' : 'Beschriftung, z. B. Bar') : 'Objekt wählen oder doppelklicken zum Beschriften'}
              disabled={!selCount}
              value={selLabel}
              maxLength={40}
              onChange={(e) => { setSelLabel(e.target.value); setzeLabel(e.target.value); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
              style={{ flex: '1 1 200px', width: 'auto' }}
            />
            <span className="ui-table-sub">ab</span>
            <input
              className="form-input"
              type="number"
              min="0"
              aria-label="Nummerieren ab"
              value={nummerAb}
              onChange={(e) => setNummerAb(e.target.value)}
              style={{ width: 70 }}
            />
            <button type="button" className="btn btn-secondary btn-sm" onClick={nummerieren} disabled={!selCount}>Auswahl nummerieren</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSelLabel(''); setzeLabel(''); }} disabled={!selCount}>Beschriftung entfernen</button>
          </div>
          <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', gap: 6 }}>
            <input
              className="form-input"
              aria-label="Name für Referenz"
              placeholder="Name für Referenz"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              style={{ flex: '1 1 200px', width: 'auto' }}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={saveAsReference}>Zu Referenzen hinzufügen</button>
            <span style={{ flex: '1 1 0' }} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportPng}>PNG exportieren</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportJson}>Als JSON speichern</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInputRef.current?.click()}>JSON laden</button>
            <input ref={fileInputRef} type="file" accept=".json" hidden onChange={loadJsonFile} />
          </div>
        </Panel>

        <div className="zp-rechts">
          <Panel title="Auswertung">
            <div className="zp-stats">
              <div className="ui-kz"><span>Personen</span><b>{statsView.pers}</b></div>
              <div className="ui-kz"><span>davon sitzend</span><b>{statsView.sitz}</b></div>
              <div className="ui-kz"><span>Zeltfläche m²</span><b>{statsView.area}</b></div>
              <div className="ui-kz"><span>m² / Sitzplatz</span><b>{statsView.pp !== null ? statsView.pp : '–'}</b></div>
              <div className="ui-kz"><span>Belegung</span><b>{statsView.fill} %</b></div>
              <div className="ui-kz"><span>Freifläche m²</span><b>{statsView.free}</b></div>
            </div>
            <div className="zp-msgs">
              {warnMsgs.map((m, i) => <div key={i} className={`zp-msg ${m.level}`}>{m.text}</div>)}
            </div>
          </Panel>

          <Panel title="Referenzen">
            <div className="ui-panel-body" style={{ display: 'grid', gap: 6 }}>
              {references.length === 0 && <p className="ui-hint">Noch keine Referenzen.</p>}
              {references.map((r) => (
                <div className="zp-ref" key={r.id}>
                  <button type="button" className="zp-itm" onClick={() => loadLayout(r.id)} title="Laden">
                    <span className="zp-nm">{r.is_reference ? '★ ' : ''}{r.name}</span>
                    <span className="ui-table-sub">
                      {zelteText(r.zelte || [{ type: r.tent_type, len: Number(r.tent_len) }])}
                      {!r.is_reference && r.created_by_name ? ` · ${r.eigenes ? 'von dir' : r.created_by_name}` : ''}
                    </span>
                  </button>
                  {r.darf_loeschen && (
                    <button type="button" className="btn btn-ghost btn-sm zp-ico" title="Referenz löschen" aria-label={`Referenz ${r.name} löschen`} onClick={() => loescheReferenz(r)}>×</button>
                  )}
                </div>
              ))}
              <p className="ui-hint" style={{ marginTop: 6 }}>★ = werkseitig aus echten Angeboten, bleibt fest. Gespeicherte Referenzen sehen alle mit Zeltplaner; löschen kann, wer sie gespeichert hat, und die Geschäftsführung.</p>
            </div>
          </Panel>

          <Panel title="Stückliste">
            <table className="ui-table"><tbody>
              {bomRows.length
                ? bomRows.map(([name, menge]) => <tr key={name}><td>{name}</td><td className="r">{menge}</td></tr>)
                : <tr><td style={{ color: 'var(--text2)' }}>noch leer</td></tr>}
            </tbody></table>
          </Panel>

          <Panel title="Richtwerte">
            <p className="ui-hint ui-panel-body" style={{ fontSize: 14 }}>
              Gang / Rettungsweg min. <b>1,20 m</b>.<br />
              Tisch zu Tisch min. <b>1,50 m</b>.<br />
              Weg vom Platz zum Gang max. <b>10 m</b>.<br />
              Flächenbedarf: stehend 0,5 · Bierzeltgarnitur 0,8 · Bankett 1,2 · Rundtisch Gala ca. 2,0 m²/Person.<br />
              <span>Planungsrichtwerte (MVStättV-Logik); Zelte dieser Größe sind Fliegende Bauten.</span>
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
