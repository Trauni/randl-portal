/**
 * Warenwirtschaft (#682, PR 7): Regeln rund um die Inventur, ohne Datenbank.
 *   nachliefern        gleiche Rechnung wie die Widmann-Zählung (utils/widmannNachliefern.js), aber mit Dezimalzahlen
 *   ueberfaellig       Lagerorte, deren Rhythmus (inventur_tage) abgelaufen ist
 *   pruefeReserviert   „davon reserviert“ aus der Zählung
 *   inventurZeilenKopf Zeilen für lager_inventur_zeile aus dem Ergebnis von inventurZeilen()
 *   widmannZuordnung   Widmann-Liste → Stamm-Artikel (Lexware-Nummer, sonst gleicher Name)
 *   inventurMarkdown   Liste zum Bestellen (wie der Markdown-Export der Widmann-Seite)
 */
const { WawiFehler, menge } = require('./wawiRegeln');

const runde = (n) => Math.round(n * 100) / 100;

/** Nachliefern = max(0, Mindest − (gezählt − reserviert)). Ohne Mindestbestand: null. */
function nachliefern(mindest, gezaehlt, reserviert) {
  if (mindest == null || mindest === '') return null;
  const m = Number(mindest);
  if (!Number.isFinite(m)) return null;
  return runde(Math.max(0, m - ((Number(gezaehlt) || 0) - (Number(reserviert) || 0))));
}

/** Zustand, in dem ein Artikel „verfügbar“ zählt: Füllung voll, Pfandartikel leer, sonst Stück. */
const basisZustand = (typ) => (typ === 'F' ? 'voll' : typ === 'P' ? 'leer' : 'stueck');

/**
 * Lagerorte mit abgelaufenem Rhythmus. Ungezählte Orte stehen schon unter „ohne Anfangsinventur“ und zählen hier nicht.
 * orte: [{ id, name, art, aktiv, gezaehlt_am, inventur_tage }]
 * @returns [{ id, name, tage, seitTagen }]
 */
function ueberfaellig(orte, jetzt = new Date()) {
  const out = [];
  for (const o of orte || []) {
    const tage = Number(o.inventur_tage);
    if (!o.aktiv || !o.gezaehlt_am || !Number.isInteger(tage) || tage <= 0) continue;
    if (!['lager', 'aussenlager', 'fahrzeug'].includes(o.art)) continue;
    const seit = Math.floor((jetzt.getTime() - new Date(o.gezaehlt_am).getTime()) / 86400000);
    if (seit >= tage) out.push({ id: o.id, name: o.name, tage, seitTagen: seit });
  }
  return out.sort((a, b) => (b.seitTagen - b.tage) - (a.seitTagen - a.tage));
}

/** „davon reserviert“: leer = nicht angegeben (null), sonst Zahl ≥ 0. */
function pruefeReserviert(v, wo) {
  if (v === undefined || v === null || v === '') return null;
  return menge(v, `${wo}, davon reserviert`);
}

/**
 * Zeilen für lager_inventur_zeile.
 * gezaehlt:  Übersicht aus inventurZeilen() [{ artikelNr, zustand, soll, ist, differenz }]
 * eingabe:   die gezählten Positionen [{ artikelNr, reserviert?, grund? }]
 * artikel:   { [artikel_nr]: Stammzeile }; mindest: Map(artikelId → { mindest })
 * Mindest und reserviert stehen nur an der Zeile im Basis-Zustand.
 */
function inventurZeilenKopf(gezaehlt, eingabe, artikel, mindest = new Map()) {
  const proNr = new Map();
  for (const [i, p] of (eingabe || []).entries()) {
    const nr = String(p.artikelNr || '').trim();
    const grund = String(p.grund ?? '').trim();
    if (grund.length > 200) throw new WawiFehler(`Position ${i + 1}: Grund höchstens 200 Zeichen`);
    proNr.set(nr, { reserviert: pruefeReserviert(p.reserviert, `Position ${i + 1}`), grund: grund || null });
  }
  return gezaehlt.map((g) => {
    const a = artikel[g.artikelNr];
    const basis = g.zustand === basisZustand(a?.typ);
    const p = proNr.get(g.artikelNr) || {};
    const m = mindest.get(Number(a?.id));
    return {
      artikelId: a.id, artikelNr: g.artikelNr, zustand: g.zustand, soll: g.soll, gezaehlt: g.ist, differenz: g.differenz,
      reserviert: basis ? (p.reserviert ?? null) : null,
      mindest: basis && m?.mindest != null ? Number(m.mindest) : null,
      grund: g.differenz ? (p.grund || null) : null,
    };
  });
}

const normal = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');

/**
 * Widmann-Liste → Stamm-Artikel. Zuerst die Lexware-Nummer (= artikel_nr), sonst gleicher Name (ohne Leerzeichen
 * und Satzzeichen). Mehrdeutig oder nichts gefunden: null, dann wählt der Mensch.
 * items: [{ id, name, mindestbestand, lexware_article_number }]; artikel: [{ artikel_nr, bezeichnung, typ }]
 * @returns [{ item, artikelNr|null, wie: 'nummer'|'name'|null }]
 */
function widmannZuordnung(items, artikel) {
  const nachNr = new Map(artikel.map((a) => [String(a.artikel_nr), a]));
  const nachName = new Map();
  for (const a of artikel) {
    const k = normal(a.bezeichnung);
    if (!k) continue;
    nachName.set(k, nachName.has(k) ? null : a); // doppelt = mehrdeutig
  }
  return items.map((item) => {
    const nr = String(item.lexware_article_number || '').trim();
    if (nr && nachNr.has(nr)) return { item, artikelNr: nr, wie: 'nummer' };
    const a = nachName.get(normal(item.name));
    return a ? { item, artikelNr: a.artikel_nr, wie: 'name' } : { item, artikelNr: null, wie: null };
  });
}

/**
 * Markdown zum Bestellen, wie der Export der Widmann-Seite.
 * kopf: { ort_name, wirksam_am, gezaehlt_von, von_name, notiz }; zeilen: [{ artikel_nr, bezeichnung, zustand, mindest, gezaehlt, reserviert }]
 */
function inventurMarkdown(kopf, zeilen) {
  const wann = new Date(kopf.wirksam_am).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const zahl = (n) => String(Number(n) || 0).replace('.', ',');
  const mitMindest = zeilen.filter((z) => z.mindest != null)
    .map((z) => ({ ...z, nachliefern: nachliefern(z.mindest, z.gezaehlt, z.reserviert) }));
  const offen = mitMindest.filter((z) => z.nachliefern > 0);
  const summe = runde(offen.reduce((s, z) => s + z.nachliefern, 0));
  let md = `# Inventur ${kopf.ort_name} – ${wann}\n\n`;
  md += `Gezählt von: ${kopf.gezaehlt_von || kopf.von_name || 'Unbekannt'}\n\n`;
  md += `Nachliefern gesamt: ${zahl(summe)} in ${offen.length} Positionen\n\n`;
  md += '| Artikel | Bezeichnung | Mindestbestand | Gezählt | Reserviert | Nachliefern |\n|---|---|---|---|---|---|\n';
  for (const z of mitMindest) {
    md += `| ${z.artikel_nr} | ${String(z.bezeichnung || '').replace(/\|/g, '/')} | ${zahl(z.mindest)} | ${zahl(z.gezaehlt)} | ${zahl(z.reserviert)} | ${zahl(z.nachliefern)} |\n`;
  }
  if (!mitMindest.length) md += '| – | ohne Mindestbestand am Ort | | | | |\n';
  if (kopf.notiz) md += `\nNotiz: ${kopf.notiz}\n`;
  return md;
}

module.exports = { nachliefern, basisZustand, ueberfaellig, pruefeReserviert, inventurZeilenKopf, widmannZuordnung, inventurMarkdown, normal };
