/**
 * Warenwirtschaft (#682, PR 5): Minderbestand mit nachgebauter Datenbank und nachgebauten Mitteilungen.
 * Geprüft: eine Unterschreitung = eine Mitteilung, Schalter warnen, Erholung schließt die Warnung, Sammel-Mitteilung.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let db; let gesendet;
function antwort(sql, werte = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  if (s.startsWith('SELECT schluessel, wert FROM wawi_einstellung')) return [Object.entries(db.schalter).map(([schluessel, wert]) => ({ schluessel, wert }))];
  if (s.startsWith('SELECT id, artikel_nr, bezeichnung, typ, gasart, gruppe_id')) return [db.artikel];
  if (s.startsWith('SELECT id, parent_id, name')) return [db.gruppen];
  if (s.startsWith('SELECT artikel_id, lager_ort_id, mindest, melde FROM lager_schwelle')) return [db.einzel];
  if (s.startsWith('SELECT gruppe_id, lager_ort_id, mindest, melde FROM lager_schwelle_gruppe')) return [[]];
  if (s.includes('FROM lager_ort ORDER BY')) return [db.orte];
  if (s.includes('FROM lager_bewegung GROUP BY lager_ort_id, artikel_id')) return [Object.entries(db.bestand).map(([k, voll]) => { const [o, a] = k.split('|'); return { lager_ort_id: Number(o), artikel_id: Number(a), voll, leer: 0, stueck: 0 }; })];
  if (s.includes("FROM lager_reservierung WHERE status = 'offen' GROUP BY")) return [[]];
  if (s.startsWith('SELECT id, artikel_id, lager_ort_id, stufe FROM lager_warnung')) return [db.warn.filter((w) => !w.erledigt_am)];
  if (s.startsWith('INSERT INTO lager_warnung')) { const [artikel_id, lager_ort_id, stufe] = werte; db.warn.push({ id: db.warn.length + 1, artikel_id, lager_ort_id, stufe, erledigt_am: null }); return [{}]; }
  if (s.startsWith('UPDATE lager_warnung SET stufe')) { const w = db.warn.find((x) => x.id === werte.at(-1)); w.stufe = werte[0]; return [{}]; }
  if (s.startsWith('UPDATE lager_warnung SET erledigt_am')) { for (const w of db.warn) if (werte[1].includes(w.id)) w.erledigt_am = werte[0]; return [{}]; }
  throw new Error(`unerwartete Abfrage: ${s}`);
}
const conn = { query: async (s, w) => antwort(s, w), beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
const pool = { query: async (s, w) => antwort(s, w), getConnection: async () => conn };
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => pool } };
require.cache[path.join(__dirname, '..', 'src', 'services', 'mitteilungen.js')] = { id: 'm', filename: 'm', loaded: true, exports: { notify: async (p, m) => { gesendet.push(m); return 1; } } };
const warnung = require('../src/services/wawiWarnung');

beforeEach(() => {
  gesendet = [];
  db = {
    schalter: { aktiv: '1', warnen: '1' },
    artikel: [1, 2, 3, 4, 5].map((id) => ({ id, artikel_nr: `A${id}`, bezeichnung: `Artikel ${id}`, typ: 'F', gruppe_id: 2, aktiv: 1, bestand_fuehren: null })),
    gruppen: [{ id: 1, parent_id: null, name: 'Gashandel', aktiv: 1 }, { id: 2, parent_id: 1, name: 'Propan', aktiv: 1 }],
    orte: [{ id: 10, schluessel: 'h', name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' }],
    einzel: [{ artikel_id: 1, lager_ort_id: 10, mindest: '5', melde: '10' }],
    bestand: { '10|1': 20 },
    warn: [],
  };
});

test('eine Unterschreitung = eine Mitteilung; Mindest danach noch einmal; Erholung schließt, neue Unterschreitung meldet wieder', async () => {
  assert.equal((await warnung.pruefe()).gemeldet, 0);
  db.bestand['10|1'] = 9;   // Meldebestand
  await warnung.pruefe();
  await warnung.pruefe();
  db.bestand['10|1'] = 8;   // weiter am Meldebestand: keine zweite Mitteilung
  await warnung.pruefe();
  assert.equal(gesendet.length, 1);
  assert.equal(gesendet[0].art, 'lager_minderbestand');
  assert.equal(gesendet[0].area, 'gashandel');
  assert.equal(gesendet[0].titel, 'Vorwarnung erreicht: A1');
  db.bestand['10|1'] = 4;   // unter Mindest: eine weitere
  await warnung.pruefe();
  db.bestand['10|1'] = 6;   // zurück auf Melde: still
  await warnung.pruefe();
  assert.equal(gesendet.length, 2);
  assert.equal(gesendet[1].titel, 'Nachbestellen, unter Mindestbestand: A1');
  db.bestand['10|1'] = 30;  // erholt
  await warnung.pruefe();
  assert.ok(db.warn.every((w) => w.erledigt_am));
  db.bestand['10|1'] = 9;
  await warnung.pruefe();
  assert.equal(gesendet.length, 3);
  assert.equal(db.warn.filter((w) => !w.erledigt_am).length, 1);
});

test('Schalter warnen aus: Warnzeilen ja, Mitteilung nein; auch nicht nachträglich beim Einschalten', async () => {
  db.schalter.warnen = '0';
  db.bestand['10|1'] = 3;
  const r = await warnung.pruefe();
  assert.equal(r.neu, 1);
  assert.equal(gesendet.length, 0);
  db.schalter.warnen = '1';
  await warnung.pruefe();
  assert.equal(gesendet.length, 0);
});

test('viele neue Unterschreitungen auf einmal: eine Sammel-Mitteilung je Bereich', async () => {
  db.einzel = [1, 2, 3, 4, 5].map((id) => ({ artikel_id: id, lager_ort_id: 10, mindest: '5', melde: '10' }));
  db.bestand = { '10|1': 0, '10|2': 0, '10|3': 9, '10|4': 9, '10|5': 0 };
  await warnung.pruefe();
  assert.equal(gesendet.length, 1);
  assert.equal(gesendet[0].titel, '5 Artikel unter Melde- oder Mindestbestand');
  assert.match(gesendet[0].text, /3 unter Mindestbestand, 2 mit Vorwarnung/);
});

test('Warenwirtschaft aus: nichts', async () => {
  db.schalter.aktiv = '0';
  assert.deepEqual(await warnung.pruefe(), { aus: true });
});
