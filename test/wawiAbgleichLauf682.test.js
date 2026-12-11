/**
 * Warenwirtschaft (#682, PR 2): Ablauf des Abgleichlaufs mit nachgebauter Datenbank.
 * Die Auswahl der Belege (SQL mit Fingerabdruck) wird hier in JavaScript nachgestellt; das SQL selbst prüft der Test nicht.
 * Geprüft: Schalter, zweiter Lauf bucht nichts, Korrektur und Storno werden nachgebucht, Fehler eines Belegs bremst die
 * anderen nicht, an Fahrer-Tabellen wird nie geschrieben, eine Verbindung je Lauf.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let db; let sqlLog; let verbindungen;
const fp = (b, t) => `${b.storniert_am || '-'}|${b.korrigiert_am || '-'}|${t?.fahrzeug || '-'}`;

function antwort(sql, werte) {
  const s = sql.replace(/\s+/g, ' ').trim();
  sqlLog.push(s);
  if (/^(INSERT|UPDATE|DELETE|REPLACE)\b[^]*\bfahrer_/i.test(s)) throw new Error('schreibt in Fahrer-Tabelle!');
  if (s.startsWith('SELECT schluessel, wert FROM wawi_einstellung')) return [Object.entries(db.schalter).map(([schluessel, wert]) => ({ schluessel, wert }))];
  if (s.includes('FROM fahrer_tour t LEFT JOIN lager_abgleich')) return [[]];   // Touren: eigener Test (wawiTourLauf682)
  if (s.includes('FROM fahrer_beleg b LEFT JOIN fahrer_tour t')) {
    const [ab, , limit] = werte;
    const kand = db.belege.filter((b) => b.erstellt_am >= ab).filter((b) => {
      const a = db.abgleich.get(b.ls_nummer);
      return !a || a.fingerabdruck !== fp(b, db.touren[b.tour_id]) || a.stand !== 'gebucht';
    }).slice(0, limit);
    return [kand.map((b) => ({ ...b, fahrzeug: db.touren[b.tour_id]?.fahrzeug ?? null, fingerabdruck: fp(b, db.touren[b.tour_id]) }))];
  }
  if (s.includes('FROM gas_artikel')) return [db.artikel];
  if (s.includes('FROM lager_ort ORDER BY')) return [db.orte];
  if (s.includes('FROM fahrer_beleg_position')) return [db.positionen.filter((p) => werte[0].includes(p.ls_nummer))];
  if (s.includes("FROM lager_bewegung WHERE quelle = 'beleg'")) {
    if (werte[0] === db.kaputt) throw new Error('Testfehler');
    const m = new Map();
    for (const z of db.journal.filter((j) => j.quelle_ref === werte[0])) {
      const k = `${z.artikel_id}|${z.lager_ort_id}|${z.zustand}|${z.kunde_nr || ''}`;
      const r = m.get(k) || { artikel_id: z.artikel_id, artikel_nr: z.artikel_nr, lager_ort_id: z.lager_ort_id, zustand: z.zustand, kunde_nr: z.kunde_nr, menge: 0 };
      r.menge += z.menge;
      m.set(k, r);
    }
    return [[...m.values()].map((r) => ({ ...r, menge: String(r.menge) }))];
  }
  if (s.startsWith('INSERT INTO lager_bewegung')) {
    for (const r of werte[0]) {
      const [vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, grund] = r;
      db.journal.push({ vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, grund });
    }
    return [{}];
  }
  if (s.startsWith('INSERT INTO lager_abgleich')) {
    const [, ref, fingerabdruck, stand, grund, zeilen] = werte;
    db.abgleich.set(ref, { fingerabdruck, stand, grund, zeilen });
    return [{}];
  }
  throw new Error(`unerwartete Abfrage: ${s}`);
}

const pool = {
  query: async (sql, werte) => antwort(sql, werte),
  getConnection: async () => {
    const c = { query: async (sql, werte) => antwort(sql, werte), beginTransaction: async () => {}, commit: async () => {}, rollback: async () => { c.rollbacks = (c.rollbacks || 0) + 1; }, release: () => { c.frei = true; } };
    verbindungen.push(c);
    return c;
  },
};
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => pool } };
const abgleich = require('../src/services/wawiAbgleich');

beforeEach(() => {
  sqlLog = []; verbindungen = [];
  db = {
    schalter: { buchen_auto: '1', buchen_ab: '2026-12-10 00:00:00', standard_lager_id: '' },
    artikel: [
      { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null },
      { id: 2, artikel_nr: '7801200', typ: 'P', bestand_fuehren: null },
    ],
    orte: [
      { id: 10, schluessel: 'hemhof', name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-09 08:00:00', geraet_id: 9 },
      { id: 20, schluessel: 'fz', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-09 08:00:00' },
      { id: 30, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
    ],
    touren: { 5: { fahrzeug: 'RO-DR 101' }, 6: { fahrzeug: null } },
    belege: [
      { ls_nummer: 'LS-T1-1', belegart: 'LS', geraet_id: 1, tour_id: 5, kunde_nr: '100', erstellt_am: '2026-12-11 09:00:00', storniert_am: null, korrigiert_am: null },
      { ls_nummer: 'LS-T1-2', belegart: 'LS', geraet_id: 1, tour_id: 6, kunde_nr: '101', erstellt_am: '2026-12-11 09:30:00', storniert_am: null, korrigiert_am: null },
      { ls_nummer: 'BV-L1-1', belegart: 'BV', geraet_id: 9, tour_id: null, kunde_nr: null, erstellt_am: '2026-12-11 10:00:00', storniert_am: null, korrigiert_am: null },
      { ls_nummer: 'LS-T1-0', belegart: 'LS', geraet_id: 1, tour_id: 5, kunde_nr: '100', erstellt_am: '2026-12-01 09:00:00', storniert_am: null, korrigiert_am: null },
    ],
    positionen: [
      { ls_nummer: 'LS-T1-1', artikel_nr: '7801100', geliefert: '3.00', leergut: '2.00', geliefert_korr: null, leergut_korr: null },
      { ls_nummer: 'LS-T1-2', artikel_nr: '7801100', geliefert: '1.00', leergut: '1.00', geliefert_korr: null, leergut_korr: null },
      { ls_nummer: 'BV-L1-1', artikel_nr: '7801100', geliefert: '2.00', leergut: '2.00', geliefert_korr: null, leergut_korr: null },
      { ls_nummer: 'LS-T1-0', artikel_nr: '7801100', geliefert: '9.00', leergut: '9.00', geliefert_korr: null, leergut_korr: null },
    ],
    journal: [], abgleich: new Map(), kaputt: null,
  };
});

test('Schalter aus oder buchen_ab leer: der Lauf liest nur die Schalter', async () => {
  db.schalter.buchen_auto = '0';
  assert.deepEqual(await abgleich.laufBelege(), { aus: true });
  db.schalter = { buchen_auto: '1', buchen_ab: '' };
  assert.deepEqual(await abgleich.laufBelege(), { aus: true });
  assert.equal(sqlLog.length, 2);
  assert.equal(verbindungen.length, 0);
});

test('erster Lauf bucht LS und BV, überspringt die Tour ohne Fahrzeug, ältere Belege nie; zweiter Lauf bucht nichts', async () => {
  const r1 = await abgleich.laufBelege();
  assert.deepEqual({ ...r1 }, { geprueft: 3, gebucht: 2, zeilen: 5, uebersprungen: 1, teilweise: 0, fehler: 0 });
  assert.equal(verbindungen.length, 1);
  assert.ok(verbindungen[0].frei);
  assert.ok(!db.journal.some((z) => z.quelle_ref === 'LS-T1-0'), 'vor buchen_ab nie gebucht');
  assert.equal(db.abgleich.get('LS-T1-2').stand, 'uebersprungen');
  assert.match(db.abgleich.get('LS-T1-2').grund, /Tour ohne Fahrzeug/);
  assert.ok(db.journal.every((z) => z.quelle === 'beleg' && z.art === 'abgang'));

  const anzahl = db.journal.length;
  const r2 = await abgleich.laufBelege();
  // Der übersprungene Beleg wird wieder angesehen (hier sofort, weil die Wartezeit im Nachbau fehlt), bucht aber nichts
  assert.equal(r2.gebucht, 0);
  assert.equal(r2.zeilen, 0);
  assert.equal(db.journal.length, anzahl);
});

test('Fahrzeug nachgetragen: der übersprungene Beleg wird gebucht', async () => {
  await abgleich.laufBelege();
  db.touren[6].fahrzeug = 'RO-DR 101';
  const r = await abgleich.laufBelege();
  assert.equal(r.gebucht, 1);
  assert.equal(db.abgleich.get('LS-T1-2').stand, 'gebucht');
});

test('Korrektur und Storno werden als Korrektur nachgebucht, danach steht der Beleg auf null', async () => {
  await abgleich.laufBelege();
  const b = db.belege.find((x) => x.ls_nummer === 'LS-T1-1');
  b.korrigiert_am = '2026-12-12 08:00:00';
  db.positionen.find((p) => p.ls_nummer === 'LS-T1-1').geliefert_korr = '2.00';
  const r = await abgleich.laufBelege();
  assert.equal(r.gebucht, 1);
  const korr = db.journal.filter((z) => z.art === 'korrektur');
  assert.deepEqual(korr.map((z) => [z.artikel_nr, z.lager_ort_id, z.menge, z.grund]).sort(), [['7801100', 20, 1, 'Büro-Korrektur'], ['7801200', 30, -1, 'Büro-Korrektur']]);

  b.storniert_am = '2026-12-12 09:00:00';
  await abgleich.laufBelege();
  const summe = new Map();
  for (const z of db.journal.filter((j) => j.quelle_ref === 'LS-T1-1')) summe.set(`${z.artikel_id}|${z.lager_ort_id}`, (summe.get(`${z.artikel_id}|${z.lager_ort_id}`) || 0) + z.menge);
  assert.ok([...summe.values()].every((v) => Math.abs(v) < 1e-9), 'nach Storno ist alles ausgeglichen');
});

test('Fehler bei einem Beleg: Rollback, als Fehler gemerkt, die anderen laufen weiter', async () => {
  db.kaputt = 'LS-T1-1';
  const r = await abgleich.laufBelege();
  assert.equal(r.fehler, 1);
  assert.equal(r.gebucht, 1);
  assert.equal(db.abgleich.get('LS-T1-1').stand, 'fehler');
  assert.equal(verbindungen[0].rollbacks, 1);
});

test('höchstens 50 Belege je Lauf', async () => {
  for (let i = 0; i < 70; i++) {
    db.belege.push({ ls_nummer: `BV-L1-${100 + i}`, belegart: 'BV', geraet_id: 9, tour_id: null, kunde_nr: null, erstellt_am: '2026-12-11 11:00:00', storniert_am: null, korrigiert_am: null });
  }
  const r = await abgleich.laufBelege();
  assert.equal(r.geprueft, abgleich.STAPEL);
});

test('einLauf wirft nie und startet nicht doppelt', async () => {
  const [a, b] = await Promise.all([abgleich.einLauf(), abgleich.einLauf()]);
  assert.ok(a.laeuftSchon || b.laeuftSchon);
  db.kaputt = null;
  pool.query = async () => { throw new Error('Datenbank weg'); };
  const r = await abgleich.einLauf();
  assert.match(r.fehlgeschlagen, /Datenbank weg/);
  pool.query = async (sql, werte) => antwort(sql, werte);
});
