// Tabelle als PDF, A4 hoch (#682: Bestände, Bestellvorschlag). Schwarz-weiß-tauglich, Kopfzeile auf jeder Seite.
// Wird erst beim Klick geladen (dynamischer Import), damit pdf-lib nicht im Hauptpaket landet.
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const A4 = [595.28, 841.89];
const RAND = 40;
const SCHWARZ = rgb(0.1, 0.1, 0.1);
const GRAU = rgb(0.38, 0.38, 0.38);
const LINIE = rgb(0.72, 0.72, 0.72);
const GROESSE = 9.5;
const ZEILE = 12.5;

const hole = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} nicht gefunden`);
  return new Uint8Array(await r.arrayBuffer());
};

/** Text auf die Breite umbrechen; ein zu langes Wort wird hart getrennt. */
function umbruch(text, font, groesse, breite) {
  const zeilen = [];
  let akt = '';
  const passt = (t) => font.widthOfTextAtSize(t, groesse) <= breite;
  for (const wort of String(text ?? '').split(/\s+/).filter(Boolean)) {
    const mit = akt ? `${akt} ${wort}` : wort;
    if (passt(mit)) { akt = mit; continue; }
    if (akt) zeilen.push(akt);
    akt = '';
    for (const z of wort) {
      if (akt && !passt(akt + z)) { zeilen.push(akt); akt = ''; }
      akt += z;
    }
  }
  if (akt || !zeilen.length) zeilen.push(akt);
  return zeilen;
}

/**
 * @param {{ titel: string, info?: string[], spalten: { titel: string, breite?: number, rechts?: boolean, fett?: boolean }[], zeilen: (string|number)[][] }} t
 *   breite in Punkt; genau eine Spalte ohne breite bekommt den Rest
 * @returns {Promise<Uint8Array>}
 */
export async function tabellePdf({ titel, info = [], spalten, zeilen }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [n, f] = await Promise.all(['DMSans-400.ttf', 'DMSans-600.ttf'].map((d) => hole(`/fonts/visitenkarte/${d}`)));
  const normal = await doc.embedFont(n, { subset: true });
  const fett = await doc.embedFont(f, { subset: true });
  const logo = await hole('/logo.png').then((b) => doc.embedPng(b)).catch(() => null);
  doc.setTitle(titel);

  const innen = A4[0] - 2 * RAND;
  const rest = innen - spalten.reduce((s, x) => s + (x.breite || 0), 0);
  let x0 = RAND;
  const sp = spalten.map((s) => { const b = s.breite || rest; const o = { ...s, x: x0, b }; x0 += b; return o; });

  let seite; let y;
  const zelle = (s, text, yy, font, farbe = SCHWARZ) => {
    const w = font.widthOfTextAtSize(text, GROESSE);
    seite.drawText(text, { x: s.rechts ? s.x + s.b - 4 - w : s.x + 4, y: yy, size: GROESSE, font, color: farbe });
  };
  const linie = (yy, dicke, farbe) => seite.drawLine({ start: { x: RAND, y: yy }, end: { x: A4[0] - RAND, y: yy }, thickness: dicke, color: farbe });
  const tabellenkopf = () => {
    sp.forEach((s) => zelle(s, s.titel, y - 10, fett));
    y -= 16;
    linie(y, 1.2, SCHWARZ);
  };

  seite = doc.addPage(A4);
  y = A4[1] - RAND;
  if (logo) seite.drawImage(logo, { x: A4[0] - RAND - 42, y: y - 42, width: 42, height: 42 });
  for (const z of umbruch(titel, fett, 17, innen - 60)) { seite.drawText(z, { x: RAND, y: y - 15, size: 17, font: fett, color: SCHWARZ }); y -= 21; }
  y -= 3;
  for (const i of info) for (const z of umbruch(i, normal, GROESSE, innen - 60)) { seite.drawText(z, { x: RAND, y: y - 10, size: GROESSE, font: normal, color: GRAU }); y -= ZEILE + 1; }
  y = Math.min(y, A4[1] - RAND - 48) - 12;
  tabellenkopf();

  for (const zeile of zeilen) {
    const texte = sp.map((s, i) => umbruch(zeile[i], s.fett ? fett : normal, GROESSE, s.b - 8));
    const hoehe = Math.max(...texte.map((t) => t.length)) * ZEILE + 6;
    if (y - hoehe < RAND + 18) { seite = doc.addPage(A4); y = A4[1] - RAND; tabellenkopf(); }
    texte.forEach((t, i) => t.forEach((z, k) => zelle(sp[i], z, y - 12 - k * ZEILE, sp[i].fett ? fett : normal)));
    y -= hoehe;
    linie(y, 0.5, LINIE);
  }

  const seiten = doc.getPages();
  seiten.forEach((s, i) => {
    const t = `Seite ${i + 1} von ${seiten.length}`;
    s.drawText(t, { x: A4[0] - RAND - normal.widthOfTextAtSize(t, 8), y: 26, size: 8, font: normal, color: GRAU });
  });
  return doc.save();
}

/** PDF bauen und herunterladen. Dateiname ohne Sonderzeichen. */
export async function ladePdf(name, tabelle) {
  const url = URL.createObjectURL(new Blob([await tabellePdf(tabelle)], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, '-')}.pdf`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
