// #552: Artikelstamm (gas_artikel) lesen und aus dem SER-Export abgleichen.
// Vorschau und Übernahme rechnen beide auf frisch gelesenen Daten (wie das Preis-Tool),
// nichts wird zwischen den Schritten im Server gemerkt.

const { getPool } = require('../db');
const { leseArtikelExport, planeAbgleich, FELDER } = require('../utils/artikelstammImport');
const { pruefeAenderung, pruefeNeuanlage, pruefeZustand, folgenAusTypwechsel, loeseGegenflasche } = require('../utils/artikelstammAendern');

const SPALTEN = ['artikel_nr', 'aktiv', 'feld_stand', ...FELDER];
const parseJson = v => (typeof v === 'string' ? JSON.parse(v) : v) || {};

// Paletten und Kappen zählen in der Gas-Auswertung (#460) nicht als Flasche
const zaehltAlsFlasche = w => (w.typ === 'F' && !/palette|kappe/i.test(w.bezeichnung || '') ? 1 : 0);

// Spalten, die die Regeln (Typ, Gasart, Pfand- oder Nutzungsflasche) für den Endzustand brauchen
const SPALTEN_REGELN = ['typ', 'bezeichnung', 'gasart', 'kategorie', 'kg_fuellung', 'pfand_artikel_nr', 'kaufflasche_artikel_nr', 'ek_gruppe', 'shop_sichtbar', 'zaehlt_als_flasche'];

// #610: Pfand, Nutzungsflaschen und Provision sind im Shop standardmäßig ausgeblendet; Füllungen bleiben ohne Wert (dann gilt das Lexware-Präfix)
const shopStandard = w => (w.typ && w.typ !== 'F' ? { shop_sichtbar: 0 } : {});

async function ladeBestand(db = getPool()) {
  const [rows] = await db.query(`SELECT ${SPALTEN.join(', ')} FROM gas_artikel`);
  return rows.map(r => ({ ...r, feld_stand: parseJson(r.feld_stand) }));
}

/** Artikelübersicht für die Seite (inkl. inaktive). */
async function liste() {
  const [rows] = await getPool().query(
    `SELECT artikel_nr, bezeichnung, typ, aktiv, un_nr, gefahrklasse, befoerderungskategorie, bezadr, fuellgewicht_kg, leergewicht_kg, fuellmenge, fuellmenge_einheit,
            ggvs_faktor, preis_netto_cent, mwst_satz, pfand_artikel_nr, kaufflasche_artikel_nr, geaendert_am
       FROM gas_artikel ORDER BY artikel_nr`);
  return rows;
}

function zusammenfassung(parsed, plan) {
  return {
    stats: parsed.stats, warnings: parsed.warnings,
    summary: { neu: plan.neu.length, ergaenzt: plan.ergaenzt.length, abweichend: plan.abweichend.length,
      unveraendert: plan.unveraendert, nurImPortal: plan.nurImPortal.length },
    neu: plan.neu.map(n => ({ artikel_nr: n.artikel_nr, bezeichnung: n.werte.bezeichnung, typ: n.werte.typ, aktiv: n.aktiv })),
    ergaenzt: plan.ergaenzt.map(e => ({ artikel_nr: e.artikel_nr, felder: Object.keys(e.werte) })),
    abweichend: plan.abweichend,
    nurImPortal: plan.nurImPortal,
  };
}

/** Bewusst gelöschte Artikel aus dem Export nehmen; Verweise auf sie (Pfand, Nutzung) leeren. */
async function ohneGeloeschte(parsed, db) {
  const [rows] = await db.query('SELECT artikel_nr FROM gas_artikel_geloescht');
  const weg = new Set(rows.map(r => r.artikel_nr));
  if (!weg.size) return parsed;
  const uebersprungen = parsed.artikel.filter(a => weg.has(a.artikel_nr)).length;
  const artikel = parsed.artikel.filter(a => !weg.has(a.artikel_nr)).map(a => {
    const werte = { ...a.werte };
    for (const f of ['pfand_artikel_nr', 'kaufflasche_artikel_nr']) if (weg.has(werte[f])) werte[f] = null;
    return { ...a, werte };
  });
  const warnings = uebersprungen ? [...parsed.warnings, `${uebersprungen} bewusst gelöschte Artikel übersprungen`] : parsed.warnings;
  return { ...parsed, artikel, warnings };
}

async function vorschau(buffer) {
  const parsed = await ohneGeloeschte(leseArtikelExport(buffer), getPool());
  const plan = planeAbgleich(await ladeBestand(), parsed.artikel);
  return zusammenfassung(parsed, plan);
}

/** Übernimmt neue Artikel und leere Felder; schreibt ein Protokoll. */
async function anwenden(buffer, quelleDatei, user = {}) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const parsed = await ohneGeloeschte(leseArtikelExport(buffer), conn);
    const bestand = await ladeBestand(conn);
    const plan = planeAbgleich(bestand, parsed.artikel);
    const stand = new Map(bestand.map(b => [b.artikel_nr, b.feld_stand]));

    for (const n of plan.neu) {
      const mitShop = shopStandard(n.werte);
      const felder = ['artikel_nr', 'aktiv', 'zaehlt_als_flasche', 'feld_stand', ...Object.keys(n.werte), ...Object.keys(mitShop)];
      const werte = [n.artikel_nr, n.aktiv ? 1 : 0, zaehltAlsFlasche(n.werte), JSON.stringify(n.feld_stand), ...Object.values(n.werte), ...Object.values(mitShop)];
      await conn.query(`INSERT INTO gas_artikel (${felder.join(', ')}) VALUES (${felder.map(() => '?').join(', ')})`, werte);
    }
    for (const e of plan.ergaenzt) {
      const keys = Object.keys(e.werte);
      const merged = { ...stand.get(e.artikel_nr), ...e.feld_stand };
      await conn.query(
        `UPDATE gas_artikel SET ${keys.map(k => `${k} = ?`).join(', ')}, feld_stand = ? WHERE artikel_nr = ?`,
        [...keys.map(k => e.werte[k]), JSON.stringify(merged), e.artikel_nr]);
    }

    const [ins] = await conn.execute(
      `INSERT INTO gas_artikel_imports (quelle, source_file, neu, ergaenzt, abweichend, details, imported_by, imported_by_name)
       VALUES ('ser', ?, ?, ?, ?, ?, ?, ?)`,
      [String(quelleDatei || 'unbekannt').slice(0, 255), plan.neu.length, plan.ergaenzt.length, plan.abweichend.length,
        JSON.stringify({ warnings: parsed.warnings, abweichend: plan.abweichend, nurImPortal: plan.nurImPortal }),
        user.id || null, user.fullName || user.username || null]);
    await conn.commit();
    console.log('[Artikelstamm]', quelleDatei, plan.neu.length, 'neu,', plan.ergaenzt.length, 'ergänzt, von', user.username);
    return { importId: ins.insertId, ...zusammenfassung(parsed, plan) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const fehler400 = msg => Object.assign(new Error(msg), { status: 400 });
const MAX_MASSE = 500;
const alsText = v => (v == null ? null : String(v));
// DECIMAL kommt als Text ('11.000'), eingegeben wird 11 – numerisch vergleichen, aber null bleibt ≠ 0
const gleichWert = (a, b) => (a == null || b == null ? a == null && b == null : alsText(a) === alsText(b) || Number(a) === Number(b));

/**
 * Einen oder mehrere Artikel ändern (Massenbearbeitung = mehrere Nummern, gleiche Werte).
 * Alles oder nichts; jede tatsächliche Änderung kommt ins Protokoll, Herkunft des Felds wird „portal“.
 * @returns {{ geaendert: number, unveraendert: number, felder: string[] }}
 */
async function aendere(nummern, eingabe, user = {}) {
  if (!Array.isArray(nummern) || !nummern.length) throw fehler400('Keine Artikel ausgewählt');
  if (nummern.length > MAX_MASSE) throw fehler400(`Höchstens ${MAX_MASSE} Artikel auf einmal`);
  const { werte, fehler } = pruefeAenderung(eingabe);
  if (fehler.length) throw fehler400(fehler.join('; '));
  if ('bezeichnung' in werte && nummern.length > 1) throw fehler400('Die Bezeichnung lässt sich nur einzeln ändern');

  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    if (werte.pfand_artikel_nr) {
      const [p] = await conn.query('SELECT typ FROM gas_artikel WHERE artikel_nr = ?', [werte.pfand_artikel_nr]);
      if (!p.length) throw fehler400(`Pfandartikel ${werte.pfand_artikel_nr} gibt es nicht`);
      if (p[0].typ !== 'P') throw fehler400(`${werte.pfand_artikel_nr} ist kein Pfandartikel (Typ P)`);
    }
    if (werte.kaufflasche_artikel_nr) {
      const [k] = await conn.query('SELECT 1 FROM gas_artikel WHERE artikel_nr = ?', [werte.kaufflasche_artikel_nr]);
      if (!k.length) throw fehler400(`Nutzung ${werte.kaufflasche_artikel_nr} gibt es nicht`);
    }
    if (werte.lieferant_id) {
      const [l] = await conn.query('SELECT 1 FROM lieferant WHERE id = ?', [werte.lieferant_id]);
      if (!l.length) throw fehler400('Lieferant gibt es nicht; zuerst in Warenwirtschaft → Einstellungen → Lieferanten aus Lexware abgleichen');
    }
    const spalten = Object.keys(werte);
    // Spalten, die für die Regeln (Typ, Gasart, Pfand/Nutzung) gebraucht werden, immer mitlesen
    const gelesen = [...new Set([...spalten, ...SPALTEN_REGELN])];
    const [rows] = await conn.query(
      `SELECT artikel_nr, feld_stand, ${gelesen.join(', ')} FROM gas_artikel WHERE artikel_nr IN (?) FOR UPDATE`, [nummern]);
    const gefunden = new Set(rows.map(r => r.artikel_nr));
    const fehlen = nummern.filter(n => !gefunden.has(n));
    if (fehlen.length) throw fehler400(`Artikel nicht gefunden: ${fehlen.slice(0, 5).join(', ')}`);

    const jetzt = new Date().toISOString();
    let geaendert = 0;
    for (const r of rows) {
      // Je Artikel können Folgeänderungen dazukommen (Typwechsel zur Nicht-Füllung leert Gasart, Pfand- und Nutzungsflasche ...)
      const w = { ...werte, ...loeseGegenflasche(werte, r) };
      if ('typ' in werte) {
        Object.assign(w, folgenAusTypwechsel(werte.typ, r), werte);
        w.zaehlt_als_flasche = zaehltAlsFlasche({ typ: werte.typ, bezeichnung: 'bezeichnung' in werte ? werte.bezeichnung : r.bezeichnung });
        if (r.typ === 'P' && werte.typ !== 'P') {
          const [verwendet] = await conn.query('SELECT artikel_nr FROM gas_artikel WHERE pfand_artikel_nr = ? LIMIT 3', [r.artikel_nr]);
          if (verwendet.length) throw fehler400(`${r.artikel_nr} ist noch Pfandflasche von ${verwendet.map(v => v.artikel_nr).join(', ')} und bleibt Typ Pfand`);
        }
      }
      // Regeln nur prüfen, wenn diese Änderung die betroffenen Felder anfasst (alte Altlasten blockieren keine anderen Änderungen)
      if (['typ', 'gasart', 'pfand_artikel_nr', 'kaufflasche_artikel_nr'].some(k => k in w)) {
        const f = pruefeZustand(r.artikel_nr, { ...r, ...w });
        if (f.length) throw fehler400(f.join('; '));
      }
      const diff = Object.keys(w).filter(k => !gleichWert(r[k], w[k]));
      if (!diff.length) continue;
      const stand = { ...parseJson(r.feld_stand), ...Object.fromEntries(diff.map(k => [k, { quelle: 'portal', am: jetzt }])) };
      await conn.query(`UPDATE gas_artikel SET ${diff.map(k => `${k} = ?`).join(', ')}, feld_stand = ? WHERE artikel_nr = ?`,
        [...diff.map(k => w[k]), JSON.stringify(stand), r.artikel_nr]);
      await conn.query('INSERT INTO gas_artikel_aenderungen (artikel_nr, feld, alt, neu, von_id, von_name) VALUES ?',
        [diff.map(k => [r.artikel_nr, k, alsText(r[k]), alsText(w[k]), user.id || null, user.fullName || user.username || null])]);
      geaendert++;
    }
    await conn.commit();
    console.log('[Artikelstamm] geändert:', geaendert, 'von', nummern.length, spalten.join(','), 'von', user.username);
    return { geaendert, unveraendert: nummern.length - geaendert, felder: spalten };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Letzte Änderungen eines Artikels. */
async function protokoll(artikelNr, limit = 50) {
  const [rows] = await getPool().query(
    `SELECT feld, alt, neu, von_name, geaendert_am FROM gas_artikel_aenderungen
      WHERE artikel_nr = ? ORDER BY id DESC LIMIT ?`, [artikelNr, limit]);
  return rows;
}

const VERWENDUNG = [
  ['fahrer_stopp_position', 'in Tourpositionen'],
  ['fahrer_beleg_position', 'in Lieferscheinen der Fahrer'],
  ['gas_beleg_position', 'in importierten Belegen (Gas-Auswertung)'],
  ['lager_bewegung', 'in Lagerbuchungen der Warenwirtschaft'], // #682
];

/** Warum ein Artikel nicht gelöscht werden darf (leer = frei). */
async function sperrgruende(conn, nummern) {
  const gruende = new Map(nummern.map(n => [n, []]));
  for (const [tabelle, text] of VERWENDUNG) {
    const [rows] = await conn.query(`SELECT DISTINCT artikel_nr FROM ${tabelle} WHERE artikel_nr IN (?)`, [nummern]);
    rows.forEach(r => gruende.get(r.artikel_nr)?.push(text));
  }
  // Verweise anderer Artikel (Pfand, Nutzung) – egal, wer löscht: bleibt der Verweiser stehen, bleibt auch das Ziel
  const freiVonVerwendung = new Set([...gruende].filter(([, g]) => !g.length).map(([n]) => n));
  const [refs] = await conn.query(
    `SELECT artikel_nr, pfand_artikel_nr, kaufflasche_artikel_nr FROM gas_artikel
      WHERE pfand_artikel_nr IN (?) OR kaufflasche_artikel_nr IN (?)`, [nummern, nummern]);
  for (const r of refs) {
    if (freiVonVerwendung.has(r.artikel_nr)) continue; // wird in diesem Lauf selbst gelöscht
    if (gruende.has(r.pfand_artikel_nr)) gruende.get(r.pfand_artikel_nr).push(`Pfandartikel von ${r.artikel_nr}`);
    if (gruende.has(r.kaufflasche_artikel_nr)) gruende.get(r.kaufflasche_artikel_nr).push(`Nutzung von ${r.artikel_nr}`);
  }
  return gruende;
}

/**
 * Artikel endgültig löschen – nur, wenn sie nirgends mehr vorkommen; sonst bleiben sie stehen und
 * werden gemeldet (dann auf inaktiv setzen). Mit pruefen=true wird nichts gelöscht.
 * Gelöschte Nummern merkt sich der Stamm, der SER-Import legt sie nicht neu an.
 */
async function loesche(nummern, user = {}, { pruefen = false } = {}) {
  if (!Array.isArray(nummern) || !nummern.length) throw fehler400('Keine Artikel ausgewählt');
  if (nummern.length > MAX_MASSE) throw fehler400(`Höchstens ${MAX_MASSE} Artikel auf einmal`);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT artikel_nr, bezeichnung FROM gas_artikel WHERE artikel_nr IN (?) FOR UPDATE', [nummern]);
    const name = new Map(rows.map(r => [r.artikel_nr, r.bezeichnung]));
    const vorhanden = [...name.keys()];
    const gruende = vorhanden.length ? await sperrgruende(conn, vorhanden) : new Map();
    const frei = vorhanden.filter(n => !gruende.get(n).length);
    const blockiert = vorhanden.filter(n => gruende.get(n).length)
      .map(n => ({ artikel_nr: n, bezeichnung: name.get(n), gruende: gruende.get(n) }));

    if (!pruefen && frei.length) {
      const von = [user.id || null, user.fullName || user.username || null];
      await conn.query('INSERT INTO gas_artikel_geloescht (artikel_nr, bezeichnung, von_id, von_name) VALUES ? ON DUPLICATE KEY UPDATE geloescht_am = NOW()',
        [frei.map(n => [n, name.get(n), ...von])]);
      await conn.query('INSERT INTO gas_artikel_aenderungen (artikel_nr, feld, alt, neu, von_id, von_name) VALUES ?',
        [frei.map(n => [n, '(Artikel)', name.get(n), 'gelöscht', ...von])]);
      await conn.query('DELETE FROM gas_artikel WHERE artikel_nr IN (?)', [frei]);
    }
    await conn.commit();
    if (!pruefen && frei.length) console.log('[Artikelstamm] gelöscht:', frei.join(','), 'von', user.username);
    return { geloescht: pruefen ? 0 : frei.length, loeschbar: frei.length, blockiert, nichtGefunden: nummern.filter(n => !name.has(n)) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Neuen Artikel von Hand anlegen (z. B. einer, der im SER-Export fehlt). */
async function lege_an(eingabe, user = {}) {
  const { artikel_nr: nr, werte, fehler } = pruefeNeuanlage(eingabe);
  if (fehler.length) throw fehler400(fehler.join('; '));

  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [da] = await conn.query('SELECT 1 FROM gas_artikel WHERE artikel_nr = ?', [nr]);
    if (da.length) throw fehler400(`Artikel ${nr} gibt es schon`);
    for (const [feld, typ] of [['pfand_artikel_nr', 'P'], ['kaufflasche_artikel_nr', null]]) {
      if (!werte[feld]) continue;
      const [z] = await conn.query('SELECT typ FROM gas_artikel WHERE artikel_nr = ?', [werte[feld]]);
      if (!z.length) throw fehler400(`${feld}: Artikel ${werte[feld]} gibt es nicht`);
      if (typ && z[0].typ !== typ) throw fehler400(`${werte[feld]} ist kein Pfandartikel (Typ P)`);
    }
    const jetzt = new Date().toISOString();
    const stand = Object.fromEntries(Object.keys(werte).map(k => [k, { quelle: 'portal', am: jetzt }]));
    const mitShop = 'shop_sichtbar' in werte ? {} : shopStandard(werte);
    const felder = ['artikel_nr', 'aktiv', 'zaehlt_als_flasche', 'feld_stand', ...Object.keys(werte), ...Object.keys(mitShop)];
    await conn.query(`INSERT INTO gas_artikel (${felder.join(', ')}) VALUES (${felder.map(() => '?').join(', ')})`,
      [nr, 1, zaehltAlsFlasche(werte), JSON.stringify(stand), ...Object.values(werte), ...Object.values(mitShop)]);
    await conn.query('DELETE FROM gas_artikel_geloescht WHERE artikel_nr = ?', [nr]);
    await conn.query('INSERT INTO gas_artikel_aenderungen (artikel_nr, feld, alt, neu, von_id, von_name) VALUES (?, ?, NULL, ?, ?, ?)',
      [nr, '(Artikel)', 'angelegt', user.id || null, user.fullName || user.username || null]);
    await conn.commit();
    console.log('[Artikelstamm] angelegt:', nr, 'von', user.username);
    return { artikel_nr: nr };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { liste, vorschau, anwenden, aendere, loesche, lege_an, protokoll, zaehltAlsFlasche, shopStandard };
