/**
 * Tour als DIN-A4-Ausdruck (#686): Ladeliste und Tourliste wie bisher aus SER. Reine Funktionen ohne DB.
 *
 * Seite 1, Ladeliste: je Artikel bestellt, voll, leer, netto kg, brutto kg, dazu ADR-Punkte der Tour.
 * Ab Seite 2, Tourliste: je Stopp in Tourreihenfolge Kundennummer, Name, Adresse, Telefon, Barzahler (rot),
 * Lieferzeit, Hinweise und Positionen mit voll, leer, brutto kg. Ein Kästchen zum Abhaken je Kunde.
 *
 * Gewichte aus dem Artikelstamm: netto = Füllgewicht, brutto = Füllgewicht + Leergewicht (Tara) der Flasche, je voller
 * Flasche. Eine Füllung nimmt das Leergewicht ihrer Pfand- oder Nutzungsflasche (utils/leergewicht.js).
 * Fehlt eine Angabe, steht „–“, und die Summe bekommt ein Sternchen (nur bekannte Gewichte).
 * Leergut wie in der Fahrer-App (#613, #614, #645): bestellte Leergut-Menge, sonst Füllung gegen Füllung bei Artikeln
 * mit Pfand- oder Nutzungsflasche und bei Pfand. Zubehör (Z) und Nutzung (S) haben kein Leergut.
 */

const { leergewichtFuer } = require('../utils/leergewicht');

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const zahlOderNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const kg = (v) => (v == null ? '–' : v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const ganz = (v) => (Number(v) || 0).toLocaleString('de-DE', { maximumFractionDigits: 2 });

/** Datum der Tour (JJJJ-MM-TT oder Date) als „Do. 10.12.2026“. */
function datumText(d) {
  const iso = d instanceof Date ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d) : String(d || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const tag = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'][new Date(`${iso}T12:00:00Z`).getUTCDay()];
  return `${tag} ${m[3]}.${m[2]}.${m[1]}`;
}

/** Leergut einer Position (siehe Kopf). */
function leergutZu(p, a) {
  const typ = a?.typ || null;
  if (typ === 'Z' || typ === 'S') return 0;
  const bestellt = zahlOderNull(p.leergut);
  if (bestellt != null && bestellt >= 0) return bestellt;
  if (a?.pfand_artikel_nr || a?.kaufflasche_artikel_nr || typ === 'P') return Number(p.soll) || 0;
  return 0;
}

/** Gewicht je voller Flasche: { netto, brutto }, je null, wenn die Angabe im Stamm fehlt. artikel: { [nr]: Zeile }. */
function gewichtZu(a, artikel = {}) {
  const netto = zahlOderNull(a?.fuellgewicht_kg);
  const tara = leergewichtFuer(a, (nr) => artikel[nr]);
  return { netto, brutto: netto != null && tara != null ? netto + tara : null };
}

/** „Straße, PLZ Ort“ → Zeilen (die Tour speichert die Adresse so, #579). */
const adressZeilen = (adresse) => String(adresse || '').split(',').map((z) => z.trim()).filter(Boolean);

/**
 * @param {object} tour     Zeile aus fahrer_tour (wie store.tourNachId: bezeichnung, datum, fahrer_name, fahrzeug, ladebasis_name)
 * @param {object[]} stopps Zeilen wie store.stopps (in Tourreihenfolge, mit positionen [{ artikelNr, soll, leergut }])
 * @param {object} artikel  { [artikelNr]: Zeile aus gas_artikel }
 * @param {Map<string, object>} [kunden]  Kundenstamm nach Kundennummer: { telefon?, barzahler? }
 * @param {object} [adr]    Ergebnis von rechneLadeliste (Punkte, Grenze, unvollständig)
 */
function druckDaten(tour, stopps, artikel, kunden = new Map(), adr = null) {
  const zeilen = new Map();
  const summe = { best: 0, voll: 0, leer: 0, netto: 0, brutto: 0, nettoLuecke: false, bruttoLuecke: false };

  const kundenListe = stopps.map((s, i) => {
    const k = kunden.get(String(s.kunde_nr)) || {};
    const positionen = s.positionen.map((p) => {
      const a = artikel[p.artikelNr];
      const voll = Math.max(0, Number(p.soll) || 0);
      const leer = leergutZu(p, a);
      const g = gewichtZu(a, artikel);
      const z = zeilen.get(p.artikelNr) || { artikelNr: p.artikelNr, bezeichnung: a?.bezeichnung || p.artikelNr, best: 0, voll: 0, leer: 0, netto: 0, brutto: 0, nettoLuecke: false, bruttoLuecke: false };
      z.best += voll; z.voll += voll; z.leer += leer;
      if (voll > 0) {
        if (g.netto == null) z.nettoLuecke = true; else z.netto += voll * g.netto;
        if (g.brutto == null) z.bruttoLuecke = true; else z.brutto += voll * g.brutto;
      }
      zeilen.set(p.artikelNr, z);
      return { artikelNr: p.artikelNr, bezeichnung: a?.bezeichnung || p.artikelNr, voll, leer, brutto: voll > 0 && g.brutto != null ? voll * g.brutto : (voll > 0 ? null : 0) };
    });
    return {
      nr: i + 1, kundeNr: s.kunde_nr, name: s.kunde_name, adresse: adressZeilen(s.kunde_adresse),
      telefon: k.telefon || null, barzahler: k.barzahler === true, lieferzeit: s.lieferzeit || null, hinweise: s.hinweise || null,
      positionen,
    };
  });

  const ladeliste = [...zeilen.values()].sort((a, b) => String(a.artikelNr).localeCompare(String(b.artikelNr), 'de', { numeric: true }));
  for (const z of ladeliste) {
    summe.best += z.best; summe.voll += z.voll; summe.leer += z.leer; summe.netto += z.netto; summe.brutto += z.brutto;
    summe.nettoLuecke ||= z.nettoLuecke; summe.bruttoLuecke ||= z.bruttoLuecke;
  }

  return {
    kopf: {
      bezeichnung: tour.bezeichnung, datum: datumText(tour.datum), fahrer: tour.fahrer_name || null, fahrzeug: tour.fahrzeug || null,
      ladebasis: tour.ladebasis_name || null, bestellungen: stopps.length, status: tour.status || null,
    },
    ladeliste, summe, kunden: kundenListe,
    adr: adr ? { punkte: adr.punkte, grenze: adr.grenze, ueber: adr.ueber, unvollstaendig: adr.unvollstaendig || [] } : null,
  };
}

const CSS = `
@page { size: A4 landscape; margin: 10mm 12mm; }
* { box-sizing: border-box; }
body { font: 10pt/1.3 Arial, Helvetica, sans-serif; color: #000; margin: 0; }
.leiste { display: flex; gap: 12px; align-items: center; padding: 10px 14px; background: #f3f1ec; border-bottom: 1px solid #ccc; font-size: 11pt; }
.leiste button { font: inherit; padding: 6px 14px; cursor: pointer; }
.blatt { padding: 6mm 4mm; }
.blatt + .blatt { page-break-before: always; break-before: page; }
h1 { font-size: 16pt; font-weight: normal; margin: 0 0 8px; }
.kopf { display: grid; grid-template-columns: 90px auto; gap: 1px 10px; margin-bottom: 14px; }
table { width: 100%; border-collapse: collapse; }
th { background: #000; color: #fff; text-align: left; padding: 2px 6px; font-weight: bold; }
td { padding: 2px 6px; vertical-align: top; }
.r { text-align: right; }
.f { font-weight: bold; font-size: 11pt; }
/* Schwarz-weiß-tauglich (#686): Linien trennen die Zeilen, die grauen Bänder sind nur Zugabe */
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
tbody.zeilen td { border-bottom: 0.75pt solid #777; }
tbody.zeilen tr:nth-child(odd) td { background: #ececec; }
tr.summe td { border-top: 2px solid #000; border-bottom: none; background: none !important; }
.kunde { break-inside: avoid; page-break-inside: avoid; margin-bottom: 10px; table-layout: fixed; border-bottom: 2px solid #000; }
.kunde td { overflow-wrap: anywhere; background: none; border-bottom: 0.5pt dotted #888; }
.kunde tr:last-child td { border-bottom: none; }
.kunde tr.band td { background: #ececec; }
.bar { color: #c00; font-weight: bold; border: 1.5px solid #000; padding: 0 3px; text-transform: uppercase; font-size: 9pt; }
.blatt { position: relative; }
.logo { position: absolute; top: 0; right: 0; width: 16mm; height: 16mm; object-fit: contain; }
@media print { .blatt .logo { top: 0; } }
.haken { display: inline-block; width: 14px; height: 14px; border: 1.5px solid #000; vertical-align: middle; }
.hinweis { font-style: italic; }
.kunde tr.infozeile td { background: #fff; }
.kunde td.info { font-size: 10.5pt; }
.fuss { margin-top: 10px; font-size: 9pt; color: #333; }
thead { display: table-header-group; }
@media print { .leiste { display: none; } .blatt { padding: 0; } }
`;

function kopfHtml(titel, k) {
  const zeilen = [['Tour', k.bezeichnung], ['Datum', k.datum], ['Fahrer', k.fahrer], ['Fahrzeug', k.fahrzeug], ['Ladebasis', k.ladebasis]].filter(([, w]) => w);
  // Logo klein oben rechts, aus dem Portal (client/public/logo.png)
  return `<img class="logo" src="/logo.png" alt=""><h1>${esc(titel)}</h1><div class="kopf">${zeilen.map(([l, w]) => `<span>${esc(l)}:</span><span>${esc(w)}</span>`).join('')}</div>`;
}

/** HTML-Seite zum Drucken (A4 quer). gedruckt: Zeitpunkt für den Fuß. */
function druckHtml(d, { gedruckt = new Date() } = {}) {
  const stern = (l) => (l ? '*' : '');
  const zeit = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(gedruckt);
  const luecke = d.summe.nettoLuecke || d.summe.bruttoLuecke;

  const ladeliste = `
<section class="blatt">
  ${kopfHtml('Ladeliste', d.kopf)}
  <div style="margin-bottom:4px">Bestellungen: ${d.kopf.bestellungen}</div>
  <table>
    <thead><tr><th class="r" style="width:90px">Nr.</th><th>Produkt</th><th class="r">best</th><th class="r">voll</th><th class="r">leer</th><th class="r">netto kg</th><th class="r">brutto kg</th></tr></thead>
    <tbody class="zeilen">${d.ladeliste.map((z) => `<tr><td class="r">${esc(z.artikelNr)}</td><td>${esc(z.bezeichnung)}</td><td class="r">${ganz(z.best)}</td><td class="r f">${ganz(z.voll)}</td><td class="r">${ganz(z.leer)}</td><td class="r">${z.voll ? kg(z.netto) + stern(z.nettoLuecke) : kg(0)}</td><td class="r">${z.voll ? kg(z.brutto) + stern(z.bruttoLuecke) : kg(0)}</td></tr>`).join('')}</tbody>
    <tbody><tr class="summe"><td colspan="2">Gesamt</td><td class="r">${ganz(d.summe.best)}</td><td class="r f">${ganz(d.summe.voll)}</td><td class="r">${ganz(d.summe.leer)}</td><td class="r">${kg(d.summe.netto)}${stern(d.summe.nettoLuecke)}</td><td class="r">${kg(d.summe.brutto)}${stern(d.summe.bruttoLuecke)}</td></tr></tbody>
  </table>
  ${d.adr ? `<p class="fuss">ADR-Punkte (1.1.3.6): <b>${ganz(Math.round(d.adr.punkte))}</b> von ${ganz(d.adr.grenze)}${d.adr.ueber ? ' – <b>über der Grenze</b>' : ''}${d.adr.unvollstaendig.length ? ` · ohne ADR-Angaben im Stamm: ${esc(d.adr.unvollstaendig.join(', '))} (Summe ist eine Untergrenze)` : ''}</p>` : ''}
  ${luecke ? '<p class="fuss">* Gewicht unvollständig: Für mindestens einen Artikel fehlt im Artikelstamm Füll- oder Leergewicht.</p>' : ''}
  <p class="fuss">Gedruckt ${esc(zeit)}${d.kopf.status === 'entwurf' ? ' · Tour ist noch Entwurf' : ''}</p>
</section>`;

  const kunden = d.kunden.map((k) => {
    // Weiße Zeile direkt unter der Kundennummer (wie SER): BARZAHLER, Lieferzeit und Lieferhinweis, über
    // KundenNr., Name und Telefon. Die Positionen laufen rechts daneben weiter. Ohne Angaben entfällt die Zeile.
    const info = [
      k.barzahler ? '<span class="bar">Barzahler</span>' : '',
      k.lieferzeit ? `<b>${esc(k.lieferzeit)}</b>` : '',
      k.hinweise ? `<span class="hinweis"><b>Lieferhinweis:</b> ${esc(k.hinweise)}</span>` : '',
    ].filter(Boolean).join(' ');
    const pos = (p) => `<td>${p ? esc(p.bezeichnung) : ''}</td>`
      + `<td class="r">${p ? `<b>${ganz(p.voll)}</b>` : ''}</td>`
      + `<td class="r">${p ? ganz(p.leer) : ''}</td>`
      + `<td class="r">${p ? (p.voll ? kg(p.brutto) : '') : ''}</td>`;
    // Zeile 0: Name; dann die Infozeile (falls vorhanden); dann die Adresszeilen
    const zeilenLinks = [{ nr: true, mitte: `<b>${esc(k.name)}</b>` }];
    if (info) zeilenLinks.push({ info });
    for (const a of k.adresse) zeilenLinks.push({ mitte: esc(a) });
    const zeilen = Math.max(zeilenLinks.length, k.positionen.length, 1);
    let rows = '';
    for (let i = 0; i < zeilen; i++) {
      const z = zeilenLinks[i] || {};
      const links = z.info
        ? `<td></td><td></td><td colspan="3" class="info">${z.info}</td>`
        : `<td>${z.nr ? '<span class="haken"></span>' : ''}</td><td class="r">${z.nr ? `<b>${k.nr}</b>` : ''}</td>`
          + `<td>${z.nr ? esc(k.kundeNr) : ''}</td><td>${z.mitte || ''}</td><td>${z.nr && k.telefon ? esc(k.telefon) : ''}</td>`;
      rows += `<tr class="${z.info ? 'infozeile' : (i % 2 ? '' : 'band')}">${links}${pos(k.positionen[i])}</tr>`;
    }
    // Feste Spaltenbreiten, damit alle Kundenblöcke untereinander gleich stehen
    return `<table class="kunde"><colgroup><col style="width:26px"><col style="width:30px"><col style="width:110px"><col style="width:30%"><col style="width:135px"><col><col style="width:46px"><col style="width:46px"><col style="width:72px"></colgroup>
      <thead><tr><th></th><th class="r">Nr.</th><th>KundenNr.</th><th>Name</th><th>Telefon</th><th>Bezeichnung</th><th class="r">voll</th><th class="r">leer</th><th class="r">brutto kg</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }).join('');

  const tourliste = `
<section class="blatt">
  ${kopfHtml('Tourliste', d.kopf)}
  ${kunden || '<p>Keine Stopps.</p>'}
  <p class="fuss">Reihenfolge wie in der Disposition geplant. ${d.kunden.length} Kunden · ${ganz(d.summe.voll)} voll · ${ganz(d.summe.leer)} leer erwartet.</p>
</section>`;

  return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><title>${esc(`Tour ${d.kopf.bezeichnung} ${d.kopf.datum}`)}</title><style>${CSS}</style></head>
<body>
<div class="leiste"><button type="button" id="drucken">Drucken</button><span>DIN A4 quer: Seite 1 Ladeliste, danach Tourliste.</span></div>
${ladeliste}
${tourliste}
<script>document.getElementById('drucken').addEventListener('click', function () { window.print(); });</script>
</body></html>`;
}

module.exports = { druckDaten, druckHtml, leergutZu, gewichtZu, datumText };
