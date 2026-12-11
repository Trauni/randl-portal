/**
 * Warenwirtschaft (#682, PR 1): Ablauf im Dienst wawiLager.buche() mit einer nachgebauten Datenbank-Verbindung.
 * Prüft Transaktion, Sperre der Lagerorte, geschriebene Journalzeilen, Vorschau ohne Schreiben und Rollback.
 * Das SQL selbst prüft dieser Test nicht (dafür braucht es eine echte MariaDB).
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let eigenePreise = [];
let journal; let orte; let protokoll; let verbindungen; let inventurKopf; let inventurZeilen; let reservierungen;
const ARTIKEL = [
  { id: 1, artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null, aktiv: 1, ek_gruppe: 'propan', kg_fuellung: '11.00' },
  { id: 4, artikel_nr: 'Z1', bezeichnung: 'Zeltplane', typ: 'Z', bestand_fuehren: 1, aktiv: 1 },
  { id: 2, artikel_nr: '7801200', bezeichnung: 'Pfand 11 kg', typ: 'P', pfand_artikel_nr: null, bestand_fuehren: null, aktiv: 1 },
  { id: 3, artikel_nr: 'VERS', bezeichnung: 'Versand', typ: 'D', bestand_fuehren: null, aktiv: 1 },
];

function antwort(sql, werte) {
  protokoll.push(sql.replace(/\s+/g, ' ').trim());
  if (/FROM lager_ort WHERE id IN/.test(sql)) return [orte.filter((o) => werte[0].includes(o.id))];
  if (/schluessel = 'beim-fuellen'/.test(sql)) return [[{ id: 13 }]];
  if (/FROM gas_artikel/.test(sql)) return [ARTIKEL];
  if (/FROM artikel_ek_preis/.test(sql)) return [eigenePreise.filter((p) => werte[0].includes(p.artikel_id))];
  if (/FROM gas_ek_preis/.test(sql)) return [[{ ek_gruppe: 'propan', gueltig_ab: '2026-11-11', preis_netto: '1.52', preisbasis: 'kg' }, { ek_gruppe: 'propan', gueltig_ab: '2027-01-01', preis_netto: '9.99', preisbasis: 'kg' }]];
  if (/FROM lager_bewegung\s+WHERE lager_ort_id IN/.test(sql)) {
    const m = new Map();
    for (const z of journal) if (werte[0].includes(z.lager_ort_id)) { const k = `${z.artikel_id}|${z.lager_ort_id}|${z.zustand}`; m.set(k, (m.get(k) || 0) + z.menge); }
    return [[...m].map(([k, menge]) => { const [artikel_id, lager_ort_id, zustand] = k.split('|'); return { artikel_id, lager_ort_id, zustand, menge: String(menge) }; })];
  }
  if (/INSERT INTO lager_bewegung/.test(sql)) {
    for (const r of werte[0]) {
      const [vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, bereich, zweck, grund, einstand_cent, von_id, von_name] = r;
      journal.push({ vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, bereich, zweck, grund, einstand_cent, von_id, von_name });
    }
    return [{ affectedRows: werte[0].length }];
  }
  if (/INSERT INTO lager_inventur \(/.test(sql)) { inventurKopf.push(werte); return [{ insertId: 50 + inventurKopf.length }]; }
  if (/INSERT INTO lager_inventur_zeile/.test(sql)) { inventurZeilen.push(...werte[0]); return [{ affectedRows: werte[0].length }]; }
  if (/INSERT INTO lager_reservierung/.test(sql)) { reservierungen.push(['setze', ...werte]); return [{ affectedRows: 1 }]; }
  if (/UPDATE lager_reservierung SET status = 'aufgehoben'/.test(sql)) { reservierungen.push(['aufheben', ...werte]); return [{ affectedRows: 1 }]; }
  if (/UPDATE lager_ort SET gezaehlt_am/.test(sql)) {
    Object.assign(orte.find((o) => o.id === werte[2]), { gezaehlt_am: werte[0], gezaehlt_von: werte[1] });
    return [{ affectedRows: 1 }];
  }
  throw new Error(`unerwartete Abfrage: ${sql}`);
}

const pool = {
  query: async (sql, werte) => antwort(sql, werte),
  getConnection: async () => {
    const c = { offen: false, commits: 0, rollbacks: 0, freigegeben: false };
    Object.assign(c, {
      beginTransaction: async () => { c.offen = true; },
      commit: async () => { c.commits++; c.offen = false; },
      rollback: async () => { c.rollbacks++; c.offen = false; },
      release: () => { c.freigegeben = true; },
      query: async (sql, werte) => antwort(sql, werte),
    });
    verbindungen.push(c);
    return c;
  },
};
// Den echten Pool durch den Nachbau ersetzen, bevor der Dienst geladen wird
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => pool } };
const lager = require('../src/services/wawiLager');

const user = { id: 7, username: 'test', fullName: 'Test Person' };
beforeEach(() => {
  eigenePreise = [];
  journal = []; protokoll = []; verbindungen = []; inventurKopf = []; inventurZeilen = []; reservierungen = [];
  orte = [
    { id: 10, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: null },
    { id: 11, name: 'Widmann', art: 'aussenlager', aktiv: 1, gezaehlt_am: '2026-12-01' },
  ];
});

test('Anfangsinventur schreibt die Differenz, markiert den Ort als gezählt und sperrt ihn', async () => {
  const jetzt = new Date(2026, 11, 11, 10, 0);
  const r = await lager.buche({ art: 'inventur', lagerOrtId: 10, gezaehltVon: 'Sepp', gezaehlt: [{ artikelNr: '7801100', voll: 12 }, { artikelNr: '7801200', leer: 3 }] }, user, { jetzt });
  assert.equal(journal.length, 2);
  assert.ok(journal.every((z) => z.quelle === 'inventur' && z.art === 'inventur' && z.vorgang_id === r.vorgangId && z.von_name === 'Test Person' && z.grund === 'gezählt von Sepp'));
  assert.deepEqual(journal.map((z) => [z.artikel_nr, z.zustand, z.menge]), [['7801100', 'voll', 12], ['7801200', 'leer', 3]]);
  assert.equal(orte[0].gezaehlt_am, jetzt);
  assert.ok(protokoll.some((s) => /FROM lager_ort WHERE id IN \(\?\) FOR UPDATE/.test(s)), 'Ort gesperrt');
  assert.equal(verbindungen[0].commits, 1);
  assert.equal(verbindungen[0].freigegeben, true);
  assert.deepEqual(r.danach.map((d) => [d.artikelNr, d.vorher, d.nachher]), [['7801100', 0, 12], ['7801200', 0, 3]]);
});

test('zweite Inventur mit gleichem Ergebnis bucht nichts, steht aber im Verlauf und setzt das Zähldatum', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  journal.push({ artikel_id: 1, lager_ort_id: 10, zustand: 'voll', menge: 12 });
  const r = await lager.buche({ art: 'inventur', lagerOrtId: 10, gezaehlt: [{ artikelNr: '7801100', voll: 12 }] }, user);
  assert.equal(r.zeilen.length, 0);
  assert.equal(journal.length, 1);
  assert.ok(!protokoll.some((s) => s.startsWith('INSERT INTO lager_bewegung')));
  // PR 7: die Zählung steht trotzdem im Verlauf, mit einer Zeile ohne Differenz
  assert.equal(inventurKopf.length, 1);
  assert.equal(inventurZeilen.length, 1);
  assert.notEqual(orte[0].gezaehlt_am, '2026-12-01');
});

test('Wareneingang mit Kopf: Lieferschein und Lieferant landen im Journal', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  await lager.buche({ art: 'eingang', lagerOrtId: 10, lieferant: 'Tyczka', lieferschein: 'LS 4711', positionen: [{ artikelNr: '7801100', menge1: 20, menge2: 18 }] }, user);
  assert.deepEqual(journal.map((z) => [z.artikel_nr, z.lager_ort_id, z.zustand, z.menge]), [['7801100', 10, 'voll', 20], ['7801200', 10, 'leer', -18], ['7801200', 13, 'leer', 18]]);
  assert.ok(journal.every((z) => z.quelle === 'hand' && z.quelle_ref === 'LS 4711' && z.grund === 'Lieferant: Tyczka'));
});

test('Vorschau rechnet, schreibt nichts und nimmt keine Verbindung aus dem Pool', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  const r = await lager.buche({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 11, positionen: [{ artikelNr: '7801100', menge1: 4 }] }, user, { vorschau: true });
  assert.equal(r.zeilen.length, 2);
  assert.equal(journal.length, 0);
  assert.equal(verbindungen.length, 0);
  assert.ok(!protokoll.some((s) => /FOR UPDATE/.test(s)));
  assert.deepEqual(r.danach.map((d) => [d.lagerOrt, d.nachher]), [['Hemhof', -4], ['Widmann', 4]]);
});

test('Fehler in der Regel: Rollback, Verbindung freigegeben, nichts geschrieben', async () => {
  await assert.rejects(lager.buche({ art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 1 }] }, user), /noch nicht gezählt/);
  await assert.rejects(lager.buche({ art: 'eingang', lagerOrtId: 11, positionen: [{ artikelNr: 'VERS', menge1: 1 }] }, user), /führt keinen Bestand/);
  assert.equal(journal.length, 0);
  assert.ok(verbindungen.every((c) => c.rollbacks === 1 && c.commits === 0 && c.freigegeben));
});

test('Datum: leer = jetzt, heute = jetzt, früher = 12 Uhr, Zukunft abgelehnt', () => {
  const jetzt = new Date(2026, 11, 11, 15, 30);
  assert.equal(lager.wirksamAm('', jetzt), jetzt);
  assert.equal(lager.wirksamAm('2026-12-11', jetzt), jetzt);
  assert.deepEqual(lager.wirksamAm('2026-12-01', jetzt), new Date(2026, 11, 1, 12, 0));
  assert.throws(() => lager.wirksamAm('2026-12-12', jetzt), /Zukunft/);
  assert.throws(() => lager.wirksamAm('2026-02-30', jetzt), /ungültig/);
  assert.throws(() => lager.wirksamAm('11.12.2026', jetzt), /JJJJ-MM-TT/);
});

test('Eigenverbrauch (PR 6): voll minus, Leergut zurück, Bereich und Zweck, Einstand aus der Preisgruppe zum Tag', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  const jetzt = new Date(2026, 11, 11, 10, 0);
  await lager.buche({ art: 'eigenverbrauch', lagerOrtId: 10, bereich: 'zeltverleih', zweck: 'Heizung Fest Prien', entnommenVon: 'Sepp',
    positionen: [{ artikelNr: '7801100', menge1: 2, menge2: 2 }, { artikelNr: 'Z1', menge1: 1 }] }, user, { jetzt });
  assert.deepEqual(journal.map((z) => [z.artikel_nr, z.zustand, z.menge, z.einstand_cent]),
    [['7801100', 'voll', -2, 3344], ['7801200', 'leer', 2, null], ['Z1', 'stueck', -1, null]]);
  assert.ok(journal.every((z) => z.art === 'eigenverbrauch' && z.bereich === 'zeltverleih' && z.zweck === 'Heizung Fest Prien' && z.grund === 'entnommen von Sepp' && z.von_name === 'Test Person'));
});

test('Eigenverbrauch ohne gültigen Bereich wird abgelehnt, nichts geschrieben', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  await assert.rejects(lager.buche({ art: 'eigenverbrauch', lagerOrtId: 10, bereich: 'privat', positionen: [{ artikelNr: '7801100', menge1: 1 }] }, user), /Bereich/);
  assert.equal(journal.length, 0);
});

test('Schwund und Defekt (PR 6): getrennte Zeilen, Grund Pflicht, Projekt als Beleg, Einstand', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  await assert.rejects(lager.buche({ art: 'schwund', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 1 }] }, user), /Grund/);
  await assert.rejects(lager.buche({ art: 'schwund', lagerOrtId: 10, grund: 'x', positionen: [{ artikelNr: '7801100', menge1: 1, menge2: 2 }] }, user), /defekt/);
  await lager.buche({ art: 'schwund', lagerOrtId: 10, grund: 'nach Fest nicht zurück', projekt: 'P-2026-114',
    positionen: [{ artikelNr: '7801100', menge1: 3, menge2: 1 }, { artikelNr: '7801200', menge1: 2 }] }, user, { jetzt: new Date(2026, 11, 11, 10, 0) });
  assert.deepEqual(journal.map((z) => [z.artikel_nr, z.zustand, z.menge, z.grund, z.einstand_cent]), [
    ['7801100', 'voll', -2, 'Schwund: nach Fest nicht zurück', 3344],
    ['7801100', 'voll', -1, 'Defekt: nach Fest nicht zurück', 1672],
    ['7801200', 'leer', -2, 'Schwund: nach Fest nicht zurück', null],
  ]);
  assert.ok(journal.every((z) => z.art === 'schwund' && z.quelle_ref === 'P-2026-114'));
});

test('Inventur als Datensatz (PR 7): Kopf und Zeilen mit Soll, Differenz, Grund, Mindest und reserviert; Zählreservierung', async () => {
  orte[1].gezaehlt_am = '2026-12-01';
  // Widmann: 10 voll gebucht, gezählt 8 (davon 2 reserviert), Mindest 12 → nachliefern 6
  await lager.buche({ art: 'umlagerung', vonOrtId: 10, nachOrtId: 11, positionen: [{ artikelNr: '7801100', menge1: 10 }] }, user).catch(() => {});
  journal.push({ artikel_id: 1, lager_ort_id: 11, zustand: 'voll', menge: 10 });
  const mindest = new Map([[1, { mindest: 12, melde: 15 }]]);
  await lager.buche({ art: 'inventur', lagerOrtId: 11, gezaehltVon: 'Sepp', notiz: 'Mittwoch',
    gezaehlt: [{ artikelNr: '7801100', voll: 8, reserviert: 2, grund: 'zwei kaputt' }, { artikelNr: '7801200', leer: 0, reserviert: 0 }] }, user, { jetzt: new Date(2026, 11, 16, 10, 0), mindest });
  assert.equal(inventurKopf.length, 1);
  const [vorgang, ortId, , gezaehltVon, notiz, positionen, differenzen] = inventurKopf[0];
  assert.deepEqual([ortId, gezaehltVon, notiz, positionen, differenzen], [11, 'Sepp', 'Mittwoch', 2, 1]);
  assert.equal(vorgang, journal[journal.length - 1].vorgang_id);
  // inventur_id, artikel_id, artikel_nr, zustand, soll, gezaehlt, differenz, reserviert, mindest, grund
  assert.deepEqual(inventurZeilen.map((z) => z.slice(1)), [
    [1, '7801100', 'voll', 10, 8, -2, 2, 12, 'zwei kaputt'],
    [2, '7801200', 'leer', 0, 0, 0, 0, null, null],
  ]);
  assert.equal(journal[journal.length - 1].grund, 'gezählt von Sepp · zwei kaputt');
  // reserviert 2 → Reservierung von Hand (fällig in 7 Tagen), reserviert 0 → aufheben
  assert.equal(reservierungen[0][0], 'setze');
  assert.deepEqual(reservierungen[0].slice(1, 7), [1, '7801100', 11, 2, '2026-12-23', 'zaehlung-11']);
  assert.deepEqual(reservierungen[1], ['aufheben', 'zaehlung-11', 2]);
  assert.equal(verbindungen.at(-1).commits, 1);
});

test('Inventur-Vorschau prüft „davon reserviert“, schreibt aber nichts', async () => {
  orte[1].gezaehlt_am = '2026-12-01';
  await assert.rejects(lager.buche({ art: 'inventur', lagerOrtId: 11, gezaehlt: [{ artikelNr: '7801100', voll: 3, reserviert: -1 }] }, user, { vorschau: true }), /reserviert/);
  const r = await lager.buche({ art: 'inventur', lagerOrtId: 11, gezaehlt: [{ artikelNr: '7801100', voll: 3, reserviert: 1 }] }, user, { vorschau: true, mindest: new Map([[1, { mindest: 5 }]]) });
  assert.equal(r.inventur[0].mindest, 5);
  assert.equal(inventurKopf.length, 0);
  assert.equal(reservierungen.length, 0);
});

test('Einstand (PR 8): eigener Einkaufspreis geht vor der Preisgruppe, Stückware mit eigenem Preis', async () => {
  orte[0].gezaehlt_am = '2026-12-01';
  eigenePreise = [
    { id: 1, artikel_id: 1, preis_cent: 140, basis: 'kg', gueltig_ab: '2026-12-01' },
    { id: 2, artikel_id: 4, preis_cent: 2500, basis: 'stueck', gueltig_ab: '2026-12-01' },
    { id: 3, artikel_id: 4, preis_cent: 9999, basis: 'stueck', gueltig_ab: '2027-01-01' },
  ];
  await lager.buche({ art: 'eigenverbrauch', lagerOrtId: 10, bereich: 'zeltverleih', positionen: [{ artikelNr: '7801100', menge1: 1 }, { artikelNr: 'Z1', menge1: 2 }] }, user, { jetzt: new Date(2026, 11, 11, 10, 0) });
  assert.deepEqual(journal.map((z) => [z.artikel_nr, z.einstand_cent]), [['7801100', 1540], ['Z1', 5000]]);
});
