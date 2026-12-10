/**
 * #672: Setzt Lexware den Sonderpreis eines Kunden selbst ein, wenn der Lieferschein ohne unitPrice kommt?
 *
 * Legt einen Lieferschein-ENTWURF für den Kunden an: je Artikel eine Zeile mit Lexware-ID und Menge 1, ohne Preis.
 * Danach liest das Skript den Entwurf wieder aus und stellt Listenpreis und den Preis in Lexware gegenüber.
 *
 *   node scripts/lexware-kundenpreis-test-672.js 10370 <Artikelnummer…>          Vorschau, schreibt nichts
 *   node scripts/lexware-kundenpreis-test-672.js 10370 <Artikelnummer…> --ja     legt den Entwurf an
 *
 * Kundennummer = Lexware-Kundennummer, Artikelnummern = Portal-Artikelstamm (gas_artikel.artikel_nr).
 * Den Entwurf danach in Lexware löschen: Belege lassen sich über die API nicht löschen.
 */
require('dotenv').config({ override: true });
const lexware = require('../src/services/lexware');
const { getPool } = require('../src/db');
const { lexwareDatum } = require('../src/services/fahrerLieferschein');

const euro = (x) => (x == null ? '–' : `${Number(x).toFixed(2).replace('.', ',')} €`);

(async () => {
  const args = process.argv.slice(2);
  const [kundenNr, ...nummern] = args.filter((a) => !a.startsWith('--'));
  if (!kundenNr || !nummern.length) throw new Error('Aufruf: node scripts/lexware-kundenpreis-test-672.js <Kundennummer> <Artikelnummer…> [--ja]');

  const kontakte = (await lexware.apiCall('GET', `/contacts?customer=true&number=${encodeURIComponent(kundenNr)}`))?.content || [];
  if (kontakte.length !== 1) throw new Error(`Kundennummer ${kundenNr}: ${kontakte.length} Lexware-Kontakte gefunden, erwartet genau einer`);
  const kontakt = kontakte[0];
  const kundenName = kontakt.company?.name || [kontakt.person?.firstName, kontakt.person?.lastName].filter(Boolean).join(' ');
  console.log(`Kunde: ${kundenNr} ${kundenName} (${kontakt.id})\n`);

  const [stamm] = await getPool().query('SELECT artikel_nr, bezeichnung, lexware_id FROM gas_artikel WHERE artikel_nr IN (?)', [nummern]);
  const lexArtikel = new Map((await lexware.listArticles()).map((a) => [String(a.id), a]));
  const zeilen = [];
  for (const nr of nummern) {
    const a = stamm.find((s) => String(s.artikel_nr) === nr);
    const lex = a?.lexware_id && lexArtikel.get(String(a.lexware_id));
    if (!lex) throw new Error(`Artikel ${nr}: ${!a ? 'nicht im Artikelstamm' : !a.lexware_id ? 'ohne Lexware-ID' : 'in Lexware nicht gefunden'}`);
    zeilen.push({ nr, lex });
    console.log(`    ${nr}  ${lex.title}  Listenpreis ${euro(lex.price?.netPrice)} netto`);
  }

  const tag = lexwareDatum(new Date());
  const payload = {
    voucherDate: tag,
    address: { contactId: kontakt.id },
    lineItems: zeilen.map(({ lex }) => ({
      type: lex.type === 'SERVICE' ? 'service' : 'material', id: lex.id, name: lex.title, quantity: 1, unitName: lex.unitName || 'Stück',
    })),
    taxConditions: { taxType: 'net' },
    shippingConditions: { shippingType: 'delivery', shippingDate: tag },
    title: 'Lieferschein',
    introduction: 'TEST #672 (Kundenpreise) – bitte löschen',
  };
  if (!args.includes('--ja')) { console.log('\nNichts angelegt. Zum Anlegen des Entwurfs mit --ja wiederholen.'); process.exit(0); }

  const neu = await lexware.createVoucher('deliverynote', payload);
  console.log(`\nEntwurf angelegt: ${neu.id}`);
  const beleg = await lexware.getVoucher('deliverynote', neu.id);
  console.log(`Nummer in Lexware: ${beleg.voucherNumber || '(Entwurf ohne Nummer)'}\n`);
  for (const [i, l] of (beleg.lineItems || []).entries()) {
    const liste = zeilen[i]?.lex.price?.netPrice;
    const inLexware = l.unitPrice?.netAmount;
    const urteil = inLexware == null ? 'kein Preis gesetzt' : Number(inLexware) === Number(liste) ? 'gleich Listenpreis' : 'ABWEICHEND (Kundenpreis?)';
    console.log(`    ${l.name}: Listenpreis ${euro(liste)}, in Lexware ${euro(inLexware)}  → ${urteil}`);
  }
  console.log('\nBitte den Entwurf in Lexware ansehen und danach löschen.');
  process.exit(0);
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
