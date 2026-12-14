/**
 * #682: Leergewicht gehört an die Flasche (Pfand, Kaufflasche), nicht an die Füllung. Plan: src/utils/leergewichtUmzug.js.
 *
 * Aufruf (als root im Portal-Ordner):
 *   node scripts/leergewicht-an-flasche-682.js              nur anzeigen, schreibt nichts
 *   node scripts/leergewicht-an-flasche-682.js --ausfuehren schreibt über den Artikelstamm (mit Protokoll, Herkunft „portal“)
 *
 * Schritte beim Ausführen: 1. verknüpfte Kaufflaschen auf Typ S, 2. Leergewicht an die Flasche, 3. Wert an der Füllung leeren.
 * Alles, was unter „Nur zur Info“ steht, bleibt unverändert und ist von Hand im Artikel zu klären.
 */
require('dotenv').config({ override: true });
const { getPool } = require('../src/db');
const stamm = require('../src/services/artikelstamm');
const { planeUmzug } = require('../src/utils/leergewichtUmzug');

const AUSFUEHREN = process.argv.includes('--ausfuehren');
const WER = { username: 'skript-682', fullName: 'Leergewicht an Flasche (#682)' };
const TYP = { F: 'Füllung', P: 'Pfand', S: 'Kaufflasche', V: 'Provision', Z: 'Zubehör', D: 'Dienstleistung' };

function abschnitt(titel, zeilen) {
  console.log(`\n== ${titel} (${zeilen.length}) ==`);
  if (!zeilen.length) console.log('    (keine)');
  for (const z of zeilen) console.log('    ' + z);
}

async function main() {
  const [artikel] = await getPool().query(
    'SELECT artikel_nr, bezeichnung, typ, aktiv, leergewicht_kg, pfand_artikel_nr, kaufflasche_artikel_nr FROM gas_artikel');
  const p = planeUmzug(artikel);

  abschnitt('1. Kaufflaschen mit falschem Typ → Typ S', p.typNachS.map((z) => `${z.artikel_nr} ${z.bezeichnung}: ${TYP[z.typ] || z.typ} → Kaufflasche (verknüpft an ${z.von})`));
  if (p.typNachS.length) console.log('    Hinweis: wie im Artikelstamm leert der Typwechsel Gasart und Flaschen-Verknüpfung an diesen Artikeln; ohne Shop-Kennzeichen werden sie im Shop ausgeblendet.');
  abschnitt('2. Leergewicht an die Flasche', p.flascheSetzen.map((z) => `${z.artikel_nr} ${z.bezeichnung}: ${z.kg} kg (aus ${z.aus})`));
  abschnitt('3. Leergewicht an der Füllung leeren', p.fuellungLeeren.map((z) => `${z.artikel_nr} ${z.bezeichnung}: ${z.kg} kg → leer (steckt in ${z.flasche})`));
  abschnitt('Nur zur Info: Pfandflasche mit falschem Typ', p.typMelden.map((z) => `${z.artikel_nr} ${z.bezeichnung}: ${TYP[z.typ] || z.typ}, verknüpft als ${z.soll === 'P' ? 'Pfand' : 'Kaufflasche'} an ${z.von}`));
  abschnitt('Nur zur Info: bleibt unverändert', p.melden);

  if (!AUSFUEHREN) { console.log('\nNichts geschrieben. Zum Schreiben mit --ausfuehren aufrufen.'); return; }

  for (const z of p.typNachS) await stamm.aendere([z.artikel_nr], { typ: 'S' }, WER);
  for (const z of p.flascheSetzen) await stamm.aendere([z.artikel_nr], { leergewicht_kg: z.kg }, WER);
  const leeren = p.fuellungLeeren.map((z) => z.artikel_nr);
  if (leeren.length) await stamm.aendere(leeren, { leergewicht_kg: null }, WER);
  console.log(`\nGeschrieben: ${p.typNachS.length} Typ, ${p.flascheSetzen.length} Flaschen, ${leeren.length} Füllungen geleert.`);
}

main()
  .catch((err) => { console.error('Fehler:', err.message); process.exitCode = 1; })
  .finally(() => getPool().end());
