/** #686: Tour als DIN-A4-Ausdruck (Ladeliste und Tourliste wie SER) – reine Funktionen ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { druckDaten, druckHtml, leergutZu, datumText } = require('../src/services/fahrerTourDruck');
const { kundeFuerApp } = require('../src/services/fahrerKundenstamm');

const artikel = {
  7801200: { artikel_nr: '7801200', bezeichnung: '11-kg Brenngas Pfand', typ: 'F', pfand_artikel_nr: 'P11', fuellgewicht_kg: 11, leergewicht_kg: 12.5 },
  7801300: { artikel_nr: '7801300', bezeichnung: '33-kg Brenngas Pfand', typ: 'F', pfand_artikel_nr: 'P33', fuellgewicht_kg: 33, leergewicht_kg: 35 },
  Z100: { artikel_nr: 'Z100', bezeichnung: 'Druckminderer', typ: 'Z', fuellgewicht_kg: null, leergewicht_kg: null },
  T030: { artikel_nr: 'T030', bezeichnung: 'Stickstoff 5.0 50L', typ: 'F', pfand_artikel_nr: 'PT', fuellgewicht_kg: 2, leergewicht_kg: null },
};
const tour = { bezeichnung: 'Male', datum: '2026-12-10', fahrer_name: 'Sepp', fahrzeug: 'RO-DR 103', ladebasis_name: 'Hemhof', status: 'freigegeben' };
const stopps = [
  { id: 1, kunde_nr: '126041', kunde_name: 'Holzbau Langl <UG>', kunde_adresse: 'Gewerbegebiet Natzing 21, 83125 Eggstätt', lieferzeit: 'bis 11:00 Uhr', hinweise: 'Hintereingang', positionen: [{ artikelNr: '7801200', soll: 2, leergut: null }] },
  { id: 2, kunde_nr: '125014', kunde_name: 'Center Imbiss', kunde_adresse: '83512 Wasserburg', positionen: [{ artikelNr: '7801300', soll: 2, leergut: 1 }, { artikelNr: 'Z100', soll: 1, leergut: null }, { artikelNr: '7801200', soll: 0, leergut: 3 }] },
  { id: 3, kunde_nr: '10040', kunde_name: 'Fa. Heiss', kunde_adresse: null, positionen: [{ artikelNr: 'T030', soll: 1, leergut: null }] },
];
const kunden = new Map([['126041', { telefon: '0172-1353417', barzahler: false }], ['125014', { barzahler: true }]]);

test('Leergut: bestellt geht vor, sonst Füllung gegen Füllung; Zubehör und Kaufflasche ohne', () => {
  assert.equal(leergutZu({ soll: 2, leergut: null }, artikel[7801200]), 2);
  assert.equal(leergutZu({ soll: 2, leergut: 1 }, artikel[7801200]), 1);
  assert.equal(leergutZu({ soll: 1, leergut: null }, artikel.Z100), 0);
  assert.equal(leergutZu({ soll: 1, leergut: 4 }, { typ: 'S' }), 0);
  assert.equal(leergutZu({ soll: 1, leergut: null }, undefined), 0, 'unbekannter Artikel: kein Leergut erfunden');
});

test('Datum mit Wochentag', () => {
  assert.equal(datumText('2026-12-10'), 'Do. 10.12.2026');
  assert.equal(datumText(new Date('2026-12-14T08:00:00Z')), 'Mo. 14.12.2026');
});

test('Ladeliste je Artikel: bestellt, voll, leer, netto und brutto kg; fehlende Gewichte werden gemeldet', () => {
  const d = druckDaten(tour, stopps, artikel, kunden);
  const z = Object.fromEntries(d.ladeliste.map((x) => [x.artikelNr, x]));
  assert.deepEqual([z[7801200].voll, z[7801200].leer, z[7801200].netto, z[7801200].brutto], [2, 5, 22, 47]);
  assert.deepEqual([z[7801300].voll, z[7801300].leer, z[7801300].netto, z[7801300].brutto], [2, 1, 66, 136]);
  assert.equal(z.Z100.leer, 0);
  assert.equal(z.Z100.nettoLuecke, true);
  assert.equal(z.T030.bruttoLuecke, true, 'ohne Leergewicht kein Brutto');
  assert.equal(z.T030.netto, 2);
  assert.deepEqual([d.summe.best, d.summe.voll, d.summe.leer], [6, 6, 7]);
  assert.equal(d.summe.netto, 90);
  assert.equal(d.summe.brutto, 183);
  assert.equal(d.summe.bruttoLuecke, true);
  assert.equal(d.kopf.datum, 'Do. 10.12.2026');
  assert.equal(d.kopf.bestellungen, 3);
});

test('Tourliste in Reihenfolge mit Adresse in Zeilen, Telefon und Barzahler aus dem Kundenstamm', () => {
  const d = druckDaten(tour, stopps, artikel, kunden);
  assert.deepEqual(d.kunden.map((k) => [k.nr, k.kundeNr, k.barzahler, k.telefon]), [[1, '126041', false, '0172-1353417'], [2, '125014', true, null], [3, '10040', false, null]]);
  assert.deepEqual(d.kunden[0].adresse, ['Gewerbegebiet Natzing 21', '83125 Eggstätt']);
  assert.deepEqual(d.kunden[2].adresse, []);
  assert.deepEqual(d.kunden[1].positionen.map((p) => [p.voll, p.leer, p.brutto]), [[2, 1, 136], [1, 0, null], [0, 3, 0]]);
});

test('HTML: A4 quer, beide Blätter, Barzahler rot, Text escaped, Drucken ohne Inline-Handler (CSP)', () => {
  const html = druckHtml(druckDaten(tour, stopps, artikel, kunden, { punkte: 66, grenze: 1000, ueber: false, unvollstaendig: ['Z100'] }), { gedruckt: new Date('2026-12-14T09:00:00Z') });
  assert.match(html, /size: A4 landscape/);
  assert.match(html, /<h1>Ladeliste<\/h1>/);
  assert.match(html, /<h1>Tourliste<\/h1>/);
  assert.match(html, /class="bar">Barzahler/);
  assert.match(html, /Holzbau Langl &lt;UG&gt;/);
  assert.doesNotMatch(html, /<UG>/);
  assert.doesNotMatch(html, /onclick=/);
  assert.match(html, /ADR-Punkte \(1\.1\.3\.6\): <b>66<\/b> von 1\.000/);
  assert.match(html, /Gewicht unvollständig/);
  // Infozeile direkt unter der Kundennummer: Lieferzeit und Lieferhinweis (Kunde 1), BARZAHLER (Kunde 2)
  assert.match(html, /class="infozeile"><td><\/td><td><\/td><td colspan="3" class="info"><b>bis 11:00 Uhr<\/b> <span class="hinweis"><b>Lieferhinweis:<\/b> Hintereingang<\/span>/);
  assert.match(html, /class="info"><span class="bar">Barzahler<\/span><\/td>/);
  assert.equal((html.match(/class="infozeile"/g) || []).length, 2, 'Kunde 3 ohne Angaben: keine Infozeile');
  assert.match(html, /47,0/);
});

test('Kundenstamm: Telefon nur, wenn vorhanden (Geräte bekommen es nicht, touren.js wählt Felder einzeln)', () => {
  assert.equal(kundeFuerApp({ customer_number: 5, name: 'X', phone: ' 08053/209630 ' }).telefon, '08053/209630');
  assert.equal('telefon' in kundeFuerApp({ customer_number: 5, name: 'X' }), false);
});
