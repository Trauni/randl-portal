/** Warenwirtschaft (#682, PR 1): Rechenregeln für Buchungen von Hand, Inventur, Schalter. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const r = require('../src/utils/wawiRegeln');
const { rechneLadeliste } = require('../src/services/fahrerLadeliste');

const artikel = {
  7801100: { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null },
  7801200: { id: 2, artikel_nr: '7801200', typ: 'P', pfand_artikel_nr: null, bestand_fuehren: null },
  T036: { id: 3, artikel_nr: 'T036', typ: 'F', pfand_artikel_nr: null, kaufflasche_artikel_nr: 'K1', bestand_fuehren: null },
  K1: { id: 4, artikel_nr: 'K1', typ: 'S', bestand_fuehren: null },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z', bestand_fuehren: null },
  V1: { id: 6, artikel_nr: 'V1', typ: 'V', bestand_fuehren: null },
  D1: { id: 7, artikel_nr: 'D1', typ: 'D', bestand_fuehren: 1 },
};
const orte = {
  10: { id: 10, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-11' },
  11: { id: 11, name: 'Widmann', art: 'aussenlager', aktiv: 1, gezaehlt_am: '2026-12-11' },
  12: { id: 12, name: 'Rimsting Tyczka', art: 'lieferant', aktiv: 1, gezaehlt_am: null },
  13: { id: 13, name: 'Beim Füllen', art: 'zaehler', aktiv: 1, gezaehlt_am: null },
  14: { id: 14, name: 'Seeon', art: 'lager', aktiv: 1, gezaehlt_am: null },
  15: { id: 15, name: 'Alt', art: 'lager', aktiv: 0, gezaehlt_am: '2026-12-11' },
};
const opt = { fuellenOrtId: 13 };
const kurz = (zeilen) => zeilen.map((z) => `${z.artikelNr}@${z.lagerOrtId} ${z.zustand} ${z.menge}`);

test('fuehrtBestand: Regel nach Typ, Entscheidung am Artikel geht vor', () => {
  for (const t of ['F', 'P', 'S', 'Z']) assert.equal(r.fuehrtBestand({ typ: t }), true, t);
  for (const t of ['D', 'V', 'K', 'M', undefined]) assert.equal(r.fuehrtBestand({ typ: t }), false, String(t));
  assert.equal(r.fuehrtBestand({ typ: 'D', bestand_fuehren: 1 }), true);
  assert.equal(r.fuehrtBestand({ typ: 'F', bestand_fuehren: 0 }), false);
  assert.equal(r.fuehrtBestand({ typ: 'F', bestand_fuehren: '0' }), false);
  assert.equal(r.fuehrtBestand(null), false);
});

test('Leergut am Pfandartikel, ohne Pfandartikel an der Füllung, gleich wie die Ladeliste (#645)', () => {
  assert.equal(r.leergutArtikelNr(artikel['7801100']), '7801200');
  assert.equal(r.leergutArtikelNr(artikel.T036), 'T036');
  // Gegenprobe mit der Ladeliste der Fahrer-App
  const ll = rechneLadeliste([{ id: 1, positionen: [{ artikelNr: '7801100', soll: 2 }, { artikelNr: 'T036', soll: 1 }] }], artikel);
  assert.deepEqual(ll.leergut.map((l) => l.artikelNr).sort(), [r.leergutArtikelNr(artikel['7801100']), r.leergutArtikelNr(artikel.T036)].sort());
});

test('Wareneingang: voll plus, Leergut minus am Lager und plus beim Füllen', () => {
  const z = r.zeilenAusBuchung({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 20, menge2: '18' }, { artikelNr: 'Z1', menge1: 5 }] }, artikel, orte, opt);
  assert.deepEqual(kurz(z), ['7801100@10 voll 20', '7801200@10 leer -18', '7801200@13 leer 18', 'Z1@10 stueck 5']);
});

test('Abgang: voll minus, Leergut plus', () => {
  const z = r.zeilenAusBuchung({ art: 'abgang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 3, menge2: 3 }] }, artikel, orte, opt);
  assert.deepEqual(kurz(z), ['7801100@10 voll -3', '7801200@10 leer 3']);
});

test('Umlagerung: Ware von → nach, Leergut zurück nach → von, Summe null', () => {
  const z = r.zeilenAusBuchung({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 11, positionen: [{ artikelNr: '7801100', menge1: 10, menge2: 8 }] }, artikel, orte, opt);
  assert.deepEqual(kurz(z), ['7801100@10 voll -10', '7801100@11 voll 10', '7801200@11 leer -8', '7801200@10 leer 8']);
  assert.equal(z.reduce((s, x) => s + x.menge, 0), 0);
});

test('Umlagerung vom Lieferanten braucht dort keine Zählung', () => {
  const z = r.zeilenAusBuchung({ art: 'umlagerung', vonOrtId: 12, nachOrtId: 10, positionen: [{ artikelNr: 'T036', menge1: 2, menge2: 2 }] }, artikel, orte, opt);
  assert.deepEqual(kurz(z), ['T036@12 voll -2', 'T036@10 voll 2', 'T036@10 leer -2', 'T036@12 leer 2']);
});

test('abgelehnte Buchungen', () => {
  const f = (e, m) => assert.throws(() => r.zeilenAusBuchung(e, artikel, orte, opt), m);
  f({ art: 'eingang', lagerOrtId: 14, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /noch nicht gezählt/);
  f({ art: 'eingang', lagerOrtId: 12, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /Lieferant/);
  f({ art: 'eingang', lagerOrtId: 13, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /Zähler/);
  f({ art: 'eingang', lagerOrtId: 15, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /deaktiviert/);
  f({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /derselbe/);
  f({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 12, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /Lieferant/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'V1', menge1: 1 }] }, /führt keinen Bestand/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'XX', menge1: 1 }] }, /gibt es nicht/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 0 }] }, /keine Menge/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: -1 }] }, /Zahl/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1.234 }] }, /Nachkommastellen/);
  f({ art: 'eingang', lagerOrtId: 10, positionen: [] }, /Keine Position/);
  f({ art: 'inventur', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, /unbekannt/);
  assert.throws(() => r.zeilenAusBuchung({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }, artikel, orte, {}), /Beim Füllen/);
});

test('Komma als Dezimaltrenner, Leergut bei Nicht-Füllung wird ignoriert', () => {
  const z = r.zeilenAusBuchung({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: '2,5', menge2: 9 }] }, artikel, orte, opt);
  assert.deepEqual(kurz(z), ['Z1@10 stueck 2.5']);
});

test('Inventur: nur die Differenz zum Soll, nicht gezählte Artikel bleiben', () => {
  const soll = r.sollKarte([
    { artikel_id: 1, lager_ort_id: 10, zustand: 'voll', menge: '12.00' },
    { artikel_id: 2, lager_ort_id: 10, zustand: 'leer', menge: '4.00' },
    { artikel_id: 5, lager_ort_id: 10, zustand: 'stueck', menge: '7.00' },
  ]);
  const { zeilen, gezaehlt } = r.inventurZeilen({ ort: orte[10], gezaehlt: [
    { artikelNr: '7801100', voll: 10 }, { artikelNr: '7801200', leer: 4 }, { artikelNr: 'T036', voll: 3, leer: 1 },
  ] }, artikel, soll);
  assert.deepEqual(kurz(zeilen), ['7801100@10 voll -2', 'T036@10 voll 3', 'T036@10 leer 1']);
  assert.equal(gezaehlt.find((g) => g.artikelNr === '7801200').differenz, 0);
  assert.ok(!zeilen.some((z) => z.artikelNr === 'Z1'), 'Z1 nicht gezählt, bleibt');
});

test('Anfangsinventur an einem ungezählten Ort ist erlaubt, alles null ergibt keine Zeile', () => {
  const { zeilen, gezaehlt } = r.inventurZeilen({ ort: orte[14], gezaehlt: [{ artikelNr: 'Z1', stueck: 0 }] }, artikel, {});
  assert.equal(zeilen.length, 0);
  assert.equal(gezaehlt.length, 1);
});

test('Inventur abgelehnt: Lieferant, Zähler, doppelte Zeile', () => {
  assert.throws(() => r.inventurZeilen({ ort: orte[12], gezaehlt: [] }, artikel, {}), /keinen eigenen Bestand/);
  assert.throws(() => r.inventurZeilen({ ort: orte[13], gezaehlt: [] }, artikel, {}), /keinen eigenen Bestand/);
  assert.throws(() => r.inventurZeilen({ ort: orte[10], gezaehlt: [{ artikelNr: 'Z1', stueck: 1 }, { artikelNr: 'Z1', stueck: 2 }] }, artikel, {}), /doppelt/);
});

test('Wareneingang, Umlagerung und Inventur nacheinander ergeben den erwarteten Bestand', () => {
  const journal = [];
  const summen = () => {
    const m = new Map();
    for (const z of journal) { const k = `${z.artikelId}|${z.lagerOrtId}|${z.zustand}`; m.set(k, (m.get(k) || 0) + z.menge); }
    return [...m].map(([k, menge]) => { const [artikel_id, lager_ort_id, zustand] = k.split('|'); return { artikel_id, lager_ort_id, zustand, menge }; });
  };
  // Anfangsinventur Hemhof: 5 voll, 2 Pfand leer
  journal.push(...r.inventurZeilen({ ort: orte[10], gezaehlt: [{ artikelNr: '7801100', voll: 5 }, { artikelNr: '7801200', leer: 2 }] }, artikel, r.sollKarte(summen())).zeilen);
  journal.push(...r.zeilenAusBuchung({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 20, menge2: 2 }] }, artikel, orte, opt));
  journal.push(...r.zeilenAusBuchung({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 11, positionen: [{ artikelNr: '7801100', menge1: 10, menge2: 6 }] }, artikel, orte, opt));
  const s = r.sollKarte(summen());
  assert.equal(s['1|10|voll'], 15);   // 5 + 20 − 10
  assert.equal(s['2|10|leer'], 6);    // 2 − 2 + 6
  assert.equal(s['1|11|voll'], 10);
  assert.equal(s['2|11|leer'], -6);   // Widmann ohne gezähltes Leergut: 6 abgeholt, also −6 (die nächste Inventur dort gleicht aus)
  assert.equal(s['2|13|leer'], 2);    // beim Füllen
  // Inventur Hemhof findet 14 voll: Differenz −1
  const inv = r.inventurZeilen({ ort: orte[10], gezaehlt: [{ artikelNr: '7801100', voll: 14 }] }, artikel, s);
  assert.deepEqual(kurz(inv.zeilen), ['7801100@10 voll -1']);
});

test('bestandDanach fasst Zeilen je Artikel, Ort, Zustand zusammen', () => {
  const zeilen = r.zeilenAusBuchung({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 2 }, { artikelNr: 'Z1', menge1: 3 }] }, artikel, orte, opt);
  assert.deepEqual(r.bestandDanach(zeilen, { '5|10|stueck': 1 }), [{ artikelNr: 'Z1', lagerOrtId: 10, zustand: 'stueck', vorher: 1, aenderung: 5, nachher: 6 }]);
});

test('Schalter: Standard aus, WAWI_AUS schlägt alles, nur freigegebene sind änderbar', () => {
  assert.equal(r.wirksameSchalter([]).aktiv, false);
  assert.equal(r.wirksameSchalter([]).werte.vorlauf_tage, '7');
  assert.equal(r.wirksameSchalter([{ schluessel: 'aktiv', wert: '1' }]).aktiv, true);
  const aus = r.wirksameSchalter([{ schluessel: 'aktiv', wert: '1' }, { schluessel: 'buchen_auto', wert: '1' }], { aus: true });
  assert.equal(aus.aktiv, false);
  assert.equal(aus.werte.buchen_auto, '0');
  assert.equal(r.pruefeSchalter('aktiv', 1), '1');
  assert.equal(r.pruefeSchalter('standard_lager_id', ''), '');
  assert.throws(() => r.pruefeSchalter('aktiv', 'ja'), /0 oder 1/);
  assert.throws(() => r.pruefeSchalter('vorlauf_tage', '3'), /nicht änderbar/);
  assert.throws(() => r.pruefeSchalter('gibtsnicht', '1'), /nicht änderbar/);
});

test('Lagerort prüfen und Schlüssel bilden', () => {
  assert.deepEqual(r.pruefeOrt({ name: ' Lager Obing ', art: 'lager', fahrzeug: '' }), { name: 'Lager Obing', art: 'lager', fahrzeug: null });
  assert.throws(() => r.pruefeOrt({ name: '', art: 'lager' }), /Name/);
  assert.throws(() => r.pruefeOrt({ name: 'X', art: 'zaehler' }), /Art/);
  assert.deepEqual(r.pruefeOrt({ aktiv: false }, { neu: false }), { aktiv: 0 });
  assert.equal(r.ortSchluessel('Fahrzeug RO-DR 101 (Ünal)'), 'fahrzeug-ro-dr-101-uenal');
});

test('Journal als CSV mit Semikolon und Komma', () => {
  const csv = r.journalAlsCsv([{ gebucht_am: new Date(2026, 11, 11, 9, 5), wirksam_am: null, art: 'eingang', artikel_nr: '7801100', bezeichnung: 'Propan; 11 kg', zustand: 'voll', menge: '20.50', lager_ort_name: 'Hemhof', quelle: 'hand', von_name: 'Test' }]);
  const [kopf, zeile] = csv.trim().split('\r\n');
  assert.match(kopf, /^Wann;Wirksam;Art/);
  assert.equal(zeile, '2026-12-11 09:05;;eingang;7801100;"Propan; 11 kg";voll;20,5;Hemhof;hand;;;;Test;;');
  // PR 6: Bereich und Zweck immer, Einstand nur auf Wunsch (Recht artikel.einkauf)
  const mit = r.journalAlsCsv([{ art: 'eigenverbrauch', artikel_nr: '7801100', zustand: 'voll', menge: -2, bereich: 'zeltverleih', zweck: 'Heizung', einstand_cent: 3344 }], { einstand: true }).split('\r\n');
  assert.ok(mit[0].endsWith(';Bereich;Zweck;Einstand netto €'));
  assert.ok(mit[1].endsWith(';Zeltverleih;Heizung;33,44'));
  assert.ok(!r.journalAlsCsv([{ einstand_cent: 3344, menge: 1 }]).includes('33,44'));
});

test('Eigenverbrauch und Schwund (PR 6): Zeilen und Einstand', () => {
  const ev = r.zeilenAusBuchung({ art: 'eigenverbrauch', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 2, menge2: 1 }] }, artikel, orte, opt);
  assert.deepEqual(ev.map((z) => [z.artikelNr, z.zustand, z.menge]), [['7801100', 'voll', -2], ['7801200', 'leer', 1]]);
  const sw = r.zeilenAusBuchung({ art: 'schwund', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 2, menge2: 2 }] }, artikel, orte, opt);
  assert.deepEqual(sw.map((z) => [z.zustand, z.menge, !!z.defekt]), [['voll', -2, true]]);
  assert.throws(() => r.zeilenAusBuchung({ art: 'schwund', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge2: 1 }] }, artikel, orte, opt), /Menge fehlt/);
  assert.equal(r.ARTEN_HAND.eigenverbrauch.recht, 'lager.entnahme');
  assert.equal(r.ARTEN_HAND.schwund.recht, 'lager.buchen');
  const preise = [{ ek_gruppe: 'propan', gueltig_ab: '2026-11-11', preis_netto: '1.52', preisbasis: 'kg' }, { ek_gruppe: 'motogas', gueltig_ab: '2026-01-01', preis_netto: '20.00', preisbasis: 'fuellung' }];
  assert.equal(r.einstandCent({ ek_gruppe: 'propan', kg_fuellung: '33' }, 1, preise, '2026-12-11'), 5016);
  assert.equal(r.einstandCent({ ek_gruppe: 'propan', kg_fuellung: '33' }, 1, preise, '2026-11-10'), null, 'vor dem ersten Preis');
  assert.equal(r.einstandCent({ ek_gruppe: 'motogas', kg_fuellung: null }, 3, preise, '2026-12-11'), 6000);
  assert.equal(r.einstandCent({ ek_gruppe: null }, 3, preise, '2026-12-11'), null);
  assert.equal(r.einstandCent({ ek_gruppe: 'propan', kg_fuellung: null }, 1, preise, '2026-12-11'), null, 'Propan ohne kg');
});
