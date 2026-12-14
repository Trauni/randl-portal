/**
 * Warenwirtschaft (#682, PR 5): Schwellen, Minderbestand, Pflegeliste. Reine Funktionen ohne Datenbank.
 *
 * Schwelle je Artikel und Lagerort, Feld für Feld (mindest, melde):
 *   Einzelwert am Artikel, sonst Vorgabe der Artikelgruppe, sonst der Gruppe darüber bis zur Sparte. Kein Wert = keine Warnung.
 * Geprüft wird gegen VERFÜGBAR (Bestand im passenden Zustand minus offene Reservierungen, HANDOFF 5.3):
 *   verfügbar < mindest  → Stufe „mindest“
 *   verfügbar ≤ melde    → Stufe „melde“
 * Gewarnt wird einmal je Unterschreitung (eine offene Zeile in lager_warnung je Artikel und Ort). Steigt die Stufe von
 * melde auf mindest, ist das die Unterschreitung des Mindestbestands: eine weitere Mitteilung. Fällt sie zurück, nicht.
 * Liegt verfügbar wieder über dem Meldebestand, ist die Warnung erledigt.
 */
const { fuehrtBestand, hatBestand } = require('./wawiRegeln');

const runde = (n) => Math.round(n * 100) / 100;
const wert = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Wirksame Schwelle.
 * artikel: { id, gruppe_id }; einzel: Map('artikelId|ortId' → { mindest, melde }); gruppe: Map('gruppeId|ortId' → {...});
 * gruppen: Map(id → { parent_id })
 * @returns { mindest, melde, herkunft: { mindest, melde } } oder null, wenn beides leer
 */
function schwelleFuer(artikel, ortId, { einzel, gruppe, gruppen }) {
  const s = { mindest: null, melde: null, herkunft: { mindest: null, melde: null } };
  const nimm = (quelle, herkunft) => {
    if (!quelle) return;
    for (const f of ['mindest', 'melde']) {
      if (s[f] == null && wert(quelle[f]) != null) { s[f] = wert(quelle[f]); s.herkunft[f] = herkunft; }
    }
  };
  nimm(einzel.get(`${artikel.id}|${ortId}`), 'artikel');
  const gesehen = new Set();
  for (let g = artikel.gruppe_id; g != null && !gesehen.has(g); g = gruppen.get(Number(g))?.parent_id ?? null) {
    gesehen.add(g);
    nimm(gruppe.get(`${g}|${ortId}`), 'gruppe');
  }
  return s.mindest == null && s.melde == null ? null : s;
}

function stufeFuer(verfuegbar, s) {
  if (!s) return null;
  if (s.mindest != null && verfuegbar < s.mindest) return 'mindest';
  if (s.melde != null && verfuegbar <= s.melde) return 'melde';
  return null;
}

/**
 * Stand aller Paare mit Schwelle.
 * artikel: [Stammzeilen mit id, gruppe_id, typ, aktiv, bestand_fuehren]; orte: [Lagerorte]
 * bestand: Map('ortId|artikelId' → { voll, leer, stueck }); reserviert: Map('ortId|artikelId' → Menge)
 * schwellen: { einzel, gruppe, gruppen } wie oben
 * @returns [{ artikelId, artikelNr, ortId, verfuegbar, mindest, melde, stufe }]
 */
function standMitSchwelle({ artikel, orte, bestand, reserviert, schwellen }) {
  const zustand = (a) => (a.typ === 'F' ? 'voll' : a.typ === 'P' ? 'leer' : 'stueck');
  const out = [];
  for (const o of orte) {
    if (!o.aktiv || !hatBestand(o) || !o.gezaehlt_am) continue;   // ungezählt: keine Zahl, keine Warnung
    for (const a of artikel) {
      if (!a.aktiv || !fuehrtBestand(a)) continue;
      const s = schwelleFuer(a, o.id, schwellen);
      if (!s) continue;
      const k = `${o.id}|${a.id}`;
      const verfuegbar = runde(Number((bestand.get(k) || {})[zustand(a)] || 0) - Number(reserviert.get(k) || 0));
      out.push({ artikelId: a.id, artikelNr: a.artikel_nr, ortId: o.id, verfuegbar, mindest: s.mindest, melde: s.melde, stufe: stufeFuer(verfuegbar, s) });
    }
  }
  return out;
}

/**
 * Was sich an den Warnungen ändert.
 * offene: Zeilen aus lager_warnung mit erledigt_am IS NULL: { id, artikel_id, lager_ort_id, stufe }
 * @returns { neu: [stand], hoch: [{ id, stand }], runter: [{ id, stand }], erledigt: [id] }
 *          neu und hoch bekommen eine Mitteilung
 */
function warnPlan(stand, offene) {
  const offen = new Map(offene.map((w) => [`${w.lager_ort_id}|${w.artikel_id}`, w]));
  const plan = { neu: [], hoch: [], runter: [], erledigt: [] };
  const gesehen = new Set();
  for (const s of stand) {
    const k = `${s.ortId}|${s.artikelId}`;
    gesehen.add(k);
    const w = offen.get(k);
    if (!s.stufe) { if (w) plan.erledigt.push(w.id); continue; }
    if (!w) plan.neu.push(s);
    else if (w.stufe === 'melde' && s.stufe === 'mindest') plan.hoch.push({ id: w.id, stand: s });
    else if (w.stufe === 'mindest' && s.stufe === 'melde') plan.runter.push({ id: w.id, stand: s });
  }
  // Schwelle entfernt, Artikel ohne Bestand oder Ort ungezählt: offene Warnung erledigt
  for (const [k, w] of offen) if (!gesehen.has(k)) plan.erledigt.push(w.id);
  return plan;
}

/** Bereich für die Empfänger aus dem Namen der Sparte (oberste Artikelgruppe). */
function spartenBereich(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('gas')) return 'gashandel';
  if (n.includes('zelt')) return 'zeltverleih';
  if (n.includes('metall') || n.includes('maschinen')) return 'metallarbeiten.vorgaenge';
  return 'lager.buchen';
}

/** Sparte (oberste Gruppe) eines Artikels. gruppen: Map(id → { parent_id, name }) */
function sparteVon(gruppeId, gruppen) {
  let g = gruppeId == null ? null : gruppen.get(Number(gruppeId));
  const gesehen = new Set();
  while (g && g.parent_id != null && !gesehen.has(g.id)) { gesehen.add(g.id); g = gruppen.get(Number(g.parent_id)); }
  return g || null;
}

/** Text der Mitteilung. */
function warnText(s, artikelName, ortName) {
  const titel = s.stufe === 'mindest' ? `Nachbestellen, unter Mindestbestand: ${s.artikelNr}` : `Vorwarnung erreicht: ${s.artikelNr}`;
  const grenze = s.stufe === 'mindest' ? `Mindest ${s.mindest}` : `Vorwarnung ${s.melde}`;
  return { titel, text: `${artikelName || s.artikelNr} · ${ortName}: verfügbar ${s.verfuegbar} (${grenze})` };
}

/**
 * Pflegeliste: Flaschen (Pfand, Nutzung) ohne Leergewicht. Füllungen brauchen keins, sie nehmen das ihrer Flasche
 * (utils/leergewicht.js). 0 gilt als gepflegt.
 */
const fehltLeergewicht = (a) => !!a.aktiv && (a.typ === 'P' || a.typ === 'S') && wert(a.leergewicht_kg) == null;

/** Eingabe einer Schwelle prüfen: leer = keine, sonst Zahl ≥ 0; Melde nicht unter Mindest. */
function pruefeSchwelle(e) {
  const { WawiFehler } = require('./wawiRegeln');
  const zahl = (v, name) => {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 999999) throw new WawiFehler(`${name}: Zahl ab 0`);
    return runde(n);
  };
  const mindest = zahl(e.mindest, 'Mindest');
  const melde = zahl(e.melde, 'Melde');
  if (mindest != null && melde != null && melde < mindest) throw new WawiFehler('Die Vorwarnung darf nicht unter dem Mindestbestand liegen (Mindest 2 = bei 1 nachbestellen; Vorwarnung leer lassen oder ab 2)');
  if (!/^\d+$/.test(String(e.lager_ort_id ?? ''))) throw new WawiFehler('Lagerort fehlt');
  const artikelId = /^\d+$/.test(String(e.artikel_id ?? '')) ? Number(e.artikel_id) : null;
  const gruppeId = /^\d+$/.test(String(e.gruppe_id ?? '')) ? Number(e.gruppe_id) : null;
  if ((artikelId == null) === (gruppeId == null)) throw new WawiFehler('Artikel oder Gruppe angeben');
  return { artikelId, gruppeId, lagerOrtId: Number(e.lager_ort_id), mindest, melde };
}

module.exports = { schwelleFuer, stufeFuer, standMitSchwelle, warnPlan, spartenBereich, sparteVon, warnText, fehltLeergewicht, pruefeSchwelle };
