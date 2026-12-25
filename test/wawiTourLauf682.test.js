/**
 * Warenwirtschaft (#682, PR 3): Tour-Abgleich im Lauf, mit nachgebauter Datenbank.
 * Die Auswahl (SQL mit Fingerabdruck) wird in JavaScript nachgestellt; das SQL selbst prüft der Test nicht.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let db; let verbindungen;
const fp = (t) => `${t.status}|${t.buero_check_am || '-'}|${t.fahrzeug || '-'}|${db.zuladungen.length}${db.tausche.length ? `|T${db.tausche.length}` : ''}`;

function antwort(sql, werte) {
  const s = sql.replace(/\s+/g, ' ').trim();
  if (/^(INSERT|UPDATE|DELETE|REPLACE)\b[^]*\bfahrer_/i.test(s)) throw new Error('schreibt in Fahrer-Tabelle!');
  if (s.startsWith('SELECT schluessel, wert FROM wawi_einstellung')) return [Object.entries(db.schalter).map(([schluessel, wert]) => ({ schluessel, wert }))];
  if (s.includes('FROM fahrer_beleg b LEFT JOIN fahrer_tour t')) return [[]];   // Beleg-Kandidaten: hier keine
  if (s.includes('FROM fahrer_tour t LEFT JOIN lager_abgleich')) {
    return [db.touren.filter((t) => {
      const a = db.abgleich.get(String(t.id));
      return !a || a.fingerabdruck !== fp(t) || a.stand !== 'gebucht';
    }).map((t) => ({ ...t, fingerabdruck: fp(t) }))];
  }
  if (s.includes('FROM gas_artikel')) return [db.artikel];
  if (s.includes('FROM lager_ort ORDER BY')) return [db.orte];
  if (s.startsWith('SELECT id, tour_id, status FROM fahrer_stopp')) return [db.stopps];
  if (s.includes('FROM fahrer_stopp_position p')) return [db.stoppPos];
  if (s.includes("typ = 'tour.zugeladen'")) return [db.zuladungen];
  if (s.includes("typ = 'stopp.tausch'")) return [db.tausche];
  if (s.includes('FROM fahrer_beleg WHERE tour_id IN')) return [db.belege];
  if (s.includes('FROM fahrer_beleg_position')) return [db.belegPos];
  if (s.includes("FROM lager_bewegung WHERE quelle = 'tour'")) {
    const m = new Map();
    for (const z of db.journal.filter((j) => j.quelle === 'tour' && j.quelle_ref === werte[0])) {
      const k = `${z.grund}|${z.artikel_id}|${z.lager_ort_id}|${z.zustand}`;
      const r = m.get(k) || { grund: z.grund, artikel_id: z.artikel_id, artikel_nr: z.artikel_nr, lager_ort_id: z.lager_ort_id, zustand: z.zustand, menge: 0 };
      r.menge += z.menge; m.set(k, r);
    }
    return [[...m.values()]];
  }
  if (s.startsWith('INSERT INTO lager_bewegung')) {
    for (const r of werte[0]) {
      const [vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, grund] = r;
      db.journal.push({ vorgang_id, wirksam_am, art, artikel_id, artikel_nr, lager_ort_id, zustand, menge, kunde_nr, quelle, quelle_ref, grund });
    }
    return [{}];
  }
  if (s.startsWith('INSERT INTO lager_abgleich')) {
    const [quelle, ref, fingerabdruck, stand, grund] = werte;
    if (quelle === 'tour') db.abgleich.set(ref, { fingerabdruck, stand, grund });
    return [{}];
  }
  throw new Error(`unerwartete Abfrage: ${s}`);
}

const pool = {
  query: async (sql, werte) => antwort(sql, werte),
  getConnection: async () => {
    const c = { query: async (sql, werte) => antwort(sql, werte), beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
    verbindungen.push(c);
    return c;
  },
};
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => pool } };
const abgleich = require('../src/services/wawiAbgleich');

beforeEach(() => {
  verbindungen = [];
  db = {
    schalter: { buchen_auto: '1', buchen_ab: '2026-12-10 00:00:00' },
    artikel: [
      { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null },
      { id: 2, artikel_nr: '7801200', typ: 'P', bestand_fuehren: null },
    ],
    orte: [
      { id: 10, schluessel: 'ladebasis-3', name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-12-09 08:00:00' },
      { id: 20, schluessel: 'fz', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-09 08:00:00' },
      { id: 30, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
    ],
    touren: [{ id: 5, datum: '2026-12-11', status: 'unterwegs', fahrzeug: 'RO-DR 101', ladebasis_id: 3, gestartet_am: '2026-12-11 07:00:00', buero_check_am: null }],
    stopps: [{ id: 1, tour_id: 5, status: 'beliefert' }],
    stoppPos: [{ stopp_id: 1, artikel_nr: '7801100', soll_menge: '5.00' }],
    zuladungen: [], tausche: [],
    belege: [{ ls_nummer: 'LS-T1-1', belegart: 'LS', geraet_id: 1, tour_id: 5, kunde_nr: '100', erstellt_am: '2026-12-11 09:00:00', storniert_am: null, korrigiert_am: null }],
    belegPos: [{ ls_nummer: 'LS-T1-1', artikel_nr: '7801100', geliefert: '3.00', leergut: '3.00', geliefert_korr: null, leergut_korr: null }],
    journal: [], abgleich: new Map(),
  };
});

const fahrzeug = () => db.journal.filter((z) => z.lager_ort_id === 20).reduce((m, z) => { const k = `${z.artikel_nr} ${z.zustand}`; m[k] = (m[k] || 0) + z.menge; return m; }, {});

test('Tour unterwegs: Ladung gebucht, Grund „Ladung“, Zeitpunkt Tourstart; zweiter Lauf bucht nichts', async () => {
  const r = await abgleich.laufAlles();
  assert.deepEqual({ ...r.touren }, { geprueft: 1, gebucht: 1, zeilen: 2, uebersprungen: 0, teilweise: 0, fehler: 0 });
  assert.equal(verbindungen.length, 1);
  assert.ok(db.journal.every((z) => z.quelle === 'tour' && z.quelle_ref === '5' && z.grund === 'Ladung' && z.art === 'umlagerung' && z.wirksam_am === '2026-12-11 07:00:00'));
  assert.deepEqual(fahrzeug(), { '7801100 voll': 5 });
  const anzahl = db.journal.length;
  await abgleich.laufAlles();
  assert.equal(db.journal.length, anzahl);
});

test('Büro-Check: Rückladung bringt die Tour am Fahrzeug auf null (mit den Lieferscheinen im Journal)', async () => {
  await abgleich.laufAlles();
  // Lieferschein vom Beleg-Abgleich, hier direkt ins Journal
  db.journal.push({ quelle: 'beleg', quelle_ref: 'LS-T1-1', artikel_id: 1, artikel_nr: '7801100', lager_ort_id: 20, zustand: 'voll', menge: -3 });
  db.journal.push({ quelle: 'beleg', quelle_ref: 'LS-T1-1', artikel_id: 2, artikel_nr: '7801200', lager_ort_id: 20, zustand: 'leer', menge: 3 });
  db.touren[0] = { ...db.touren[0], status: 'beendet', buero_check_am: '2026-12-11 17:00:00' };
  const r = await abgleich.laufAlles();
  assert.equal(r.touren.gebucht, 1);
  assert.deepEqual(fahrzeug(), { '7801100 voll': 0, '7801200 leer': 0 });
  const rueck = db.journal.filter((z) => z.grund === 'Rückladung');
  assert.ok(rueck.every((z) => z.wirksam_am === '2026-12-11 17:00:00'));
  assert.equal(db.abgleich.get('5').grund, null, 'kein Unterschied zur Fahrzeugansicht');
});

test('Fahrzeug ohne Lagerort: Tour übersprungen, nichts gebucht', async () => {
  db.touren[0].fahrzeug = 'RO-XX 1';
  const r = await abgleich.laufAlles();
  assert.equal(r.touren.uebersprungen, 1);
  assert.equal(db.journal.length, 0);
  assert.match(db.abgleich.get('5').grund, /keinem Lagerort/);
});

test('laufBelege fragt keine Touren ab', async () => {
  const r = await abgleich.laufBelege();
  assert.deepEqual({ ...r }, { geprueft: 0, gebucht: 0, zeilen: 0, uebersprungen: 0, teilweise: 0, fehler: 0 });
});

test('Tausch (#734): kommt er erst nach dem Büro-Check an, liegen die Defekten danach an der Ladebasis und das Fahrzeug ist leer', async () => {
  db.touren[0] = { ...db.touren[0], status: 'beendet', buero_check_am: '2026-12-11 17:00:00' };
  await abgleich.laufAlles();
  db.tausche = [{ uuid: 'x1', tour_id: 5, stopp_id: 1, geraet_zeit: '2026-12-11 10:00:00', payload: JSON.stringify({ getauscht_am: '2026-12-11T09:00:00Z', positionen: [{ artikelId: '7801100', voll: 1, defekt: 2 }] }) }];
  await abgleich.laufAlles();
  const summe = (ort, zustand) => db.journal.filter((z) => z.lager_ort_id === ort && z.artikel_nr === '7801100' && z.zustand === zustand).reduce((n, z) => n + z.menge, 0);
  assert.deepEqual([summe(10, 'defekt'), summe(20, 'defekt')], [2, 0]);
  assert.deepEqual([summe(10, 'voll'), summe(20, 'voll')], [-4, 3], '5 geladen, 3 geliefert (bucht der Beleg), 1 getauscht, 1 zurück');
  assert.deepEqual(db.journal.filter((z) => z.art === 'tausch').map((z) => [z.grund, z.zustand, z.menge]), [['Tausch defekt x1', 'voll', -1], ['Tausch defekt x1', 'defekt', 2]]);
  const n = db.journal.length;
  await abgleich.laufAlles();
  assert.equal(db.journal.length, n);
});

test('Tausch storniert (#737): nach dem Büro-Check geht der Bestand zurück, das Fahrzeug bleibt leer', async () => {
  const x = (uuid, voll, defekt) => ({ uuid, tour_id: 5, stopp_id: 1, geraet_zeit: '2026-12-11 10:00:00', payload: JSON.stringify({ getauscht_am: '2026-12-11T09:00:00Z', positionen: [{ artikelId: '7801100', voll, defekt }] }) });
  const summe = (ort, zustand) => db.journal.filter((z) => z.lager_ort_id === ort && z.artikel_nr === '7801100' && z.zustand === zustand).reduce((n, z) => n + z.menge, 0);
  db.tausche = [x('falsch', 1, 2), x('richtig', 1, 1)];
  db.touren[0] = { ...db.touren[0], status: 'beendet', buero_check_am: '2026-12-11 17:00:00' };
  await abgleich.laufAlles();
  assert.deepEqual([summe(10, 'voll'), summe(20, 'voll'), summe(10, 'defekt'), summe(20, 'defekt')], [-5, 3, 3, 0]);
  const vorher = db.journal.length;
  db.tausche = [x('richtig', 1, 1)];   // die Abfrage liefert stornierte nicht mehr
  await abgleich.laufAlles();
  assert.deepEqual([summe(10, 'voll'), summe(20, 'voll'), summe(10, 'defekt'), summe(20, 'defekt')], [-4, 3, 1, 0]);
  assert.deepEqual([...new Set(db.journal.slice(vorher).map((z) => z.art))], ['korrektur'], 'nur Gegenbuchungen, nichts gelöscht');
  const n = db.journal.length;
  await abgleich.laufAlles();
  assert.equal(db.journal.length, n);
});
