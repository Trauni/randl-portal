/**
 * Warenwirtschaft (#682, PR 7): Artikel und Mindestbestände der Widmann-Liste (widmann_stock_items, nur lesen)
 * als Schwellen am Lagerort Widmann übernehmen. Die alte Widmann-Seite und ihre Tabellen bleiben unverändert.
 */
const { getPool } = require('../db');
const { WawiFehler, fuehrtBestand } = require('../utils/wawiRegeln');
const I = require('../utils/wawiInventurRegeln');
const warnung = require('./wawiWarnung');

async function widmannOrt(pool) {
  const [[o]] = await pool.query("SELECT id, name, art, aktiv FROM lager_ort WHERE schluessel = 'widmann'");
  return o || null;
}

/** Vorschlag: je Gas der Widmann-Liste der Stamm-Artikel (Lexware-Nummer oder Name) und die Schwelle, die heute am Ort steht. */
async function vorschlag() {
  const pool = getPool();
  const ort = await widmannOrt(pool);
  const [items] = await pool.query(
    'SELECT id, name, mindestbestand, lexware_article_number, sort_order FROM widmann_stock_items WHERE active = 1 ORDER BY sort_order, name');
  const [stamm] = await pool.query('SELECT id, artikel_nr, bezeichnung, typ, gasart, bestand_fuehren, aktiv FROM gas_artikel WHERE aktiv = 1');
  const artikel = stamm.filter(fuehrtBestand);
  const [schwellen] = ort ? await pool.query('SELECT artikel_id, mindest, melde FROM lager_schwelle WHERE lager_ort_id = ?', [ort.id]) : [[]];
  const jetzt = new Map(schwellen.map((s) => [Number(s.artikel_id), s]));
  const nachNr = new Map(artikel.map((a) => [a.artikel_nr, a]));
  return {
    ort,
    artikel: artikel.map((a) => ({ artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ })).sort((x, y) => x.artikel_nr.localeCompare(y.artikel_nr)),
    zeilen: I.widmannZuordnung(items, artikel).map(({ item, artikelNr, wie }) => {
      const a = artikelNr ? nachNr.get(artikelNr) : null;
      const s = a ? jetzt.get(a.id) : null;
      return {
        itemId: item.id, name: item.name, mindestbestand: item.mindestbestand, lexware: item.lexware_article_number || null,
        artikelNr, wie, bisher: s ? { mindest: s.mindest == null ? null : Number(s.mindest), melde: s.melde == null ? null : Number(s.melde) } : null,
      };
    }),
  };
}

/**
 * Übernehmen: zuordnung [{ itemId, artikelNr }]; leere artikelNr = diese Zeile auslassen.
 * Mindest = Mindestbestand der Widmann-Liste. Ein vorhandener Meldebestand bleibt, wenn er nicht darunter liegt.
 */
async function uebernehmen(zuordnung, user) {
  const pool = getPool();
  const ort = await widmannOrt(pool);
  if (!ort || !ort.aktiv) throw new WawiFehler('Lagerort Widmann fehlt oder ist deaktiviert');
  if (!Array.isArray(zuordnung) || !zuordnung.length) throw new WawiFehler('Nichts zum Übernehmen');
  const [items] = await pool.query('SELECT id, name, mindestbestand FROM widmann_stock_items WHERE active = 1');
  const itemNachId = new Map(items.map((i) => [Number(i.id), i]));
  const [stamm] = await pool.query('SELECT id, artikel_nr, typ, bestand_fuehren, aktiv FROM gas_artikel');
  const nachNr = new Map(stamm.map((a) => [a.artikel_nr, a]));
  const [schwellen] = await pool.query('SELECT artikel_id, melde FROM lager_schwelle WHERE lager_ort_id = ?', [ort.id]);
  const melde = new Map(schwellen.map((s) => [Number(s.artikel_id), s.melde == null ? null : Number(s.melde)]));

  const plan = [];
  const doppelt = new Set();
  for (const z of zuordnung) {
    const nr = String(z.artikelNr || '').trim();
    if (!nr) continue;
    const item = itemNachId.get(Number(z.itemId));
    if (!item) throw new WawiFehler(`Widmann-Zeile ${z.itemId} gibt es nicht (mehr)`);
    const a = nachNr.get(nr);
    if (!a || !fuehrtBestand(a)) throw new WawiFehler(`${item.name}: Artikel ${nr} fehlt im Stamm oder führt keinen Bestand`);
    if (doppelt.has(a.id)) throw new WawiFehler(`Artikel ${nr} ist zwei Widmann-Zeilen zugeordnet`);
    doppelt.add(a.id);
    const m = Number(item.mindestbestand) || 0;
    const alt = melde.get(a.id);
    plan.push({ artikel_id: a.id, lager_ort_id: ort.id, mindest: m, melde: alt != null && alt >= m ? alt : null });
  }
  if (!plan.length) throw new WawiFehler('Keiner Zeile ist ein Artikel zugeordnet');
  for (const p of plan) await warnung.setzeSchwelle(p, user);
  return { uebernommen: plan.length, ortId: ort.id };
}

module.exports = { vorschlag, uebernehmen };
