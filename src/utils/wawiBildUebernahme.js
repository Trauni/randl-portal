/**
 * #682 PR 8b: einmalige Übernahme der Shop-Produktbilder in die Artikelbilder (reine Planung, ohne Dateien und Datenbank).
 *
 * dateien: [{ name: 'RG-7801100.jpg', quelle: 'hochgeladen' | 'standard', pfad }]
 *          je Name höchstens eine Zeile; das hochgeladene Bild geht vor dem Standardbild (wie im Shop)
 * stamm:   [{ id, artikel_nr }] aus gas_artikel
 * mitBild: Set der artikel_id, die schon ein Artikelbild haben (die bleiben unberührt, Lauf ist wiederholbar)
 */
const PRAEFIX_RE = /^([A-Za-zÄÖÜäöü]+)-/;

function planeBildUebernahme(dateien, stamm, mitBild = new Set()) {
  const nachNr = new Map(stamm.map((a) => [String(a.artikel_nr).toUpperCase(), a]));
  const zeilen = []; const ohneArtikel = []; const schonBild = []; const doppelt = [];
  const vergeben = new Map();
  // bei zwei Bildern für einen Artikel: das im Shop hochgeladene vor dem Standardbild, sonst nach Namen
  const rang = (d) => (d.quelle === 'hochgeladen' ? 0 : 1);
  const sortiert = [...dateien].sort((a, b) => rang(a) - rang(b) || a.name.localeCompare(b.name));
  for (const d of sortiert) {
    const stammName = d.name.replace(/\.jpe?g$/i, '');
    // erst ohne Präfix (RG-7801100 → 7801100), dann der ganze Name (Artikel ohne Präfix)
    const a = nachNr.get(stammName.replace(PRAEFIX_RE, '').toUpperCase()) || nachNr.get(stammName.toUpperCase());
    if (!a) { ohneArtikel.push(d.name); continue; }
    if (mitBild.has(Number(a.id))) { schonBild.push(`${a.artikel_nr} (${d.name})`); continue; }
    if (vergeben.has(a.artikel_nr)) { doppelt.push(`${d.name} → ${a.artikel_nr}, schon ${vergeben.get(a.artikel_nr)}`); continue; }
    vergeben.set(a.artikel_nr, d.name);
    zeilen.push({ artikel_nr: a.artikel_nr, datei: d.name, quelle: d.quelle, pfad: d.pfad });
  }
  return { zeilen, ohneArtikel, schonBild, doppelt };
}

/** Dateiliste aus beiden Ordnern: hochgeladen zählt nur, wenn die CMS-Config es unter images führt (sonst zeigt der Shop das Standardbild). */
function dateiListe(standard, hochgeladen, versionen = {}) {
  const m = new Map();
  for (const d of standard) m.set(d.name, { ...d, quelle: 'standard' });
  for (const d of hochgeladen) if (versionen[`products/${d.name}`]) m.set(d.name, { ...d, quelle: 'hochgeladen' });
  return [...m.values()];
}

module.exports = { planeBildUebernahme, dateiListe };
