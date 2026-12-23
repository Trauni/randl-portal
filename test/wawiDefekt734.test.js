/** #734: Defekte Flaschen als eigener Bestand – Tausch, Umlagerung, Inventur, Ausgang an den Lieferanten, Rückladung. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const r = require('../src/utils/wawiRegeln');
const I = require('../src/utils/wawiInventurRegeln');
const { sollAusTour, abgleichTour, ladebasisOrte } = require('../src/utils/wawiTourRegeln');
const { kontextAus } = require('../src/utils/wawiAbgleichRegeln');
const { filtereBestand } = require('../client/src/utils/wawiFilter');

const artikel = {
  P33: { id: 1, artikel_nr: 'P33', typ: 'F', pfand_artikel_nr: 'L33' },
  L33: { id: 2, artikel_nr: 'L33', typ: 'P', bestand_fuehren: 0 },     // wie im Betrieb: Pfand führt keinen Bestand
  T036: { id: 3, artikel_nr: 'T036', typ: 'F', pfand_artikel_nr: null },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z' },
};
const ORTE = [
  { id: 10, schluessel: 'ladebasis-3', name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
  { id: 12, schluessel: 'tyczka', name: 'Rimsting Tyczka', art: 'lieferant', aktiv: 1 },
  { id: 20, schluessel: 'fz-1', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
];
const orte = Object.fromEntries(ORTE.map((o) => [o.id, o]));
const kontext = { ...kontextAus(ORTE), ladebasisOrte: ladebasisOrte(ORTE) };
const kurz = (zeilen) => zeilen.map((z) => `${z.artikelNr}@${z.lagerOrtId} ${z.zustand} ${z.menge}`);
const buche = (e) => kurz(r.zeilenAusBuchung(e, artikel, orte, { fuellenOrtId: 13 }));

test('Tausch: volle gehen ab, defekte kommen dazu, Mengen unabhängig, kein Leergut', () => {
  assert.deepEqual(buche({ art: 'tausch', lagerOrtId: 10, positionen: [{ artikelNr: 'P33', menge1: 1, menge2: 2 }] }), ['P33@10 voll -1', 'P33@10 defekt 2']);
  assert.deepEqual(buche({ art: 'tausch', lagerOrtId: 10, positionen: [{ artikelNr: 'P33', menge2: 1 }] }), ['P33@10 defekt 1']);
  assert.deepEqual(buche({ art: 'tausch', lagerOrtId: 20, positionen: [{ artikelNr: 'T036', menge1: 1 }] }), ['T036@20 voll -1']);
});

test('Defekte an den Lieferanten: nur der Bestand „defekt“ sinkt', () => {
  assert.deepEqual(buche({ art: 'anlieferant', lagerOrtId: 10, positionen: [{ artikelNr: 'P33', menge1: 2 }] }), ['P33@10 defekt -2']);
});

test('Umlagerung nimmt Defekte in Richtung der Ware mit, auch allein', () => {
  assert.deepEqual(buche({ art: 'umlagerung', vonOrtId: 20, nachOrtId: 10, positionen: [{ artikelNr: 'P33', menge1: 3, menge3: 2 }] }),
    ['P33@20 voll -3', 'P33@10 voll 3', 'P33@20 defekt -2', 'P33@10 defekt 2']);
  assert.deepEqual(buche({ art: 'umlagerung', vonOrtId: 20, nachOrtId: 10, positionen: [{ artikelNr: 'P33', menge3: 1 }] }), ['P33@20 defekt -1', 'P33@10 defekt 1']);
});

test('abgelehnt: Defekte an anderem als einer Füllung, vom Lieferanten, ohne Menge', () => {
  assert.throws(() => buche({ art: 'tausch', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }), /keine Füllung/);
  assert.throws(() => buche({ art: 'anlieferant', lagerOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1 }] }), /keine Füllung/);
  assert.throws(() => buche({ art: 'umlagerung', vonOrtId: 20, nachOrtId: 10, positionen: [{ artikelNr: 'Z1', menge1: 1, menge3: 1 }] }), /keine Füllung/);
  assert.throws(() => buche({ art: 'umlagerung', vonOrtId: 12, nachOrtId: 10, positionen: [{ artikelNr: 'P33', menge3: 1 }] }), /keine Defekten/);
  assert.throws(() => buche({ art: 'tausch', lagerOrtId: 10, positionen: [{ artikelNr: 'P33' }] }), /keine Menge/);
  assert.throws(() => buche({ art: 'tausch', lagerOrtId: 12, positionen: [{ artikelNr: 'P33', menge1: 1 }] }), /Lieferant/);
});

test('andere Arten übersehen eine Menge „defekt“ nicht heimlich als Leergut', () => {
  assert.deepEqual(buche({ art: 'abgang', lagerOrtId: 10, positionen: [{ artikelNr: 'T036', menge1: 1, menge3: 5 }] }), ['T036@10 voll -1']);
});

const soll = { '1|10|voll': 9, '1|10|defekt': 3, '3|10|voll': 4, '3|10|leer': 6 };
const zaehle = (gezaehlt) => { const x = r.inventurZeilen({ ort: orte[10], gezaehlt }, artikel, soll); return [kurz(x.zeilen), x.gezaehlt.map((g) => g.zustand)]; };

test('Inventur: Defekte zählen; ohne Angabe bleiben sie, wie sie sind (auch bei alter Seite)', () => {
  assert.deepEqual(zaehle([{ artikelNr: 'P33', voll: 9, defekt: 1 }]), [['P33@10 defekt -2'], ['voll', 'defekt']]);
  assert.deepEqual(zaehle([{ artikelNr: 'P33', voll: 8 }]), [['P33@10 voll -1'], ['voll']]);
  assert.deepEqual(zaehle([{ artikelNr: 'P33', voll: 8, defekt: '' }]), [['P33@10 voll -1'], ['voll']]);
  assert.deepEqual(zaehle([{ artikelNr: 'P33', voll: '', defekt: 0 }]), [['P33@10 defekt -3'], ['defekt']], 'nur Defekte gezählt: volle bleiben');
});

test('Inventur: leeres Feld neben einem ausgefüllten bleibt, wie auf der Seite versprochen', () => {
  assert.deepEqual(zaehle([{ artikelNr: 'T036', voll: 5, leer: '' }]), [['T036@10 voll 1'], ['voll']]);
  assert.deepEqual(zaehle([{ artikelNr: 'T036', voll: 5, leer: 0 }]), [['T036@10 voll 1', 'T036@10 leer -6'], ['voll', 'leer']]);
});

test('Inventur: ohne passende Menge abgelehnt statt auf 0 gezählt; Rest „defekt“ nach Typwechsel lässt sich wegzählen', () => {
  assert.throws(() => zaehle([{ artikelNr: 'Z1', voll: '', stueck: '', defekt: '2' }]), /keine passende Menge/);
  assert.throws(() => zaehle([{ artikelNr: 'P33' }]), /keine passende Menge/);
  const x = r.inventurZeilen({ ort: orte[10], gezaehlt: [{ artikelNr: 'Z1', defekt: 0 }] }, artikel, { '5|10|stueck': 7, '5|10|defekt': 2 });
  assert.deepEqual(kurz(x.zeilen), ['Z1@10 defekt -2']);
});

test('„davon reserviert“ gilt auch, wenn nur Leergut oder Defekte gezählt sind', () => {
  assert.deepEqual(I.reservierungenAus([{ artikelNr: 'T036', leer: 3, reserviert: '2' }, { artikelNr: 'P33', defekt: 1, reserviert: 0 }, { artikelNr: 'Z1', stueck: 1, reserviert: '' }], artikel),
    [{ artikelId: 3, artikelNr: 'T036', reserviert: 2 }, { artikelId: 1, artikelNr: 'P33', reserviert: 0 }]);
});

test('Inventur im Verlauf: Mindest und reserviert nur an der Zeile „voll“', () => {
  const { gezaehlt } = r.inventurZeilen({ ort: orte[10], gezaehlt: [{ artikelNr: 'P33', voll: 9, defekt: 1 }] }, artikel, soll);
  const z = I.inventurZeilenKopf(gezaehlt, [{ artikelNr: 'P33', reserviert: '2' }], artikel, new Map([[1, { mindest: 12 }]]));
  assert.deepEqual(z.map((x) => [x.zustand, x.mindest, x.reserviert]), [['voll', 12, 2], ['defekt', null, null]]);
});

test('Filter „Mit Bestand“ zeigt auch Artikel, von denen nur Defekte da sind', () => {
  const z = { artikel_nr: 'P33', voll: 0, leer: 0, stueck: 0, defekt: 1 };
  assert.equal(filtereBestand([z]).length, 1);
  assert.equal(filtereBestand([{ ...z, defekt: 0 }]).length, 0);
});

// Tour 29 vom 23.12.2026: Kebap-Haus Rott 5 geplant, 2 getauscht, 1 verkauft; Mekan 61 1 hin, 2 defekt zurück
const tour = { id: 29, datum: '2026-12-23', status: 'beendet', fahrzeug: 'RO-DR 101', ladebasis_id: 3, gestartet_am: '2026-12-23 07:00:00', buero_check_am: '2026-12-23 16:00:00' };
const stopps = [{ status: 'beliefert', positionen: [{ artikel_nr: 'P33', soll_menge: '6.00' }] }];
const beleg = { ls_nummer: 'BV-T1-0001', belegart: 'BV', tour_id: 29, geraet_rolle: 'tablet', erstellt_am: '2026-12-23 10:00:00', storniert_am: null, ist: [],
  positionen: [{ artikel_nr: 'P33', geliefert: '1.00', leergut: '1.00' }] };
const tausche = [
  { positionen: [{ artikel_nr: 'P33', voll: 1, defekt: 2 }] },
  { positionen: [{ artikel_nr: 'P33', voll: 2, defekt: 2 }] },
];
const rueck = (d) => kurz(sollAusTour({ tour, stopps, zuladungen: [], belege: [beleg], ...d }, artikel, kontext).zeilen.filter((z) => z.teil === 'rueckladung')).sort();

test('Rückladung: unbenutzte volle als voll, Defekte als defekt an die Ladebasis', () => {
  // 6 geladen, 1 verkauft, 3 getauscht = 2 voll zurück; 4 defekt zurück
  assert.deepEqual(rueck({ tausche }), ['P33@10 defekt 4', 'P33@10 voll 2', 'P33@20 defekt -4', 'P33@20 voll -2']);
});

test('Rückladung ohne Tausch wie bisher', () => {
  assert.deepEqual(rueck({}), ['P33@10 voll 5', 'P33@20 voll -5']);
});

test('Tausch am Fahrzeug: volle ab, Defekte dazu, mit der Rückladung bleibt vom Tausch nichts am Fahrzeug', () => {
  const alle = sollAusTour({ tour, stopps, zuladungen: [], belege: [beleg], tausche }, artikel, kontext).zeilen;
  assert.deepEqual(kurz(alle.filter((z) => z.teil === 'tausch')).sort(), ['P33@20 defekt 4', 'P33@20 voll -3']);
  const amFahrzeug = (zustand) => alle.filter((z) => z.lagerOrtId === 20 && z.zustand === zustand).reduce((n, z) => n + z.menge, 0);
  assert.equal(amFahrzeug('defekt'), 0);
  assert.equal(amFahrzeug('voll'), 1, 'der Rest ist die verkaufte Flasche, die bucht die Quittung ab');
});

test('Tausch im Journal: eigene Art, ein zweiter Tausch ist wieder ein Tausch, Artikel ohne Füllung wird gemeldet', () => {
  const unterwegs = { ...tour, status: 'unterwegs', buero_check_am: null };
  const zeit = new Date('2026-12-23T10:30:00Z');
  const lauf = (liste, ist) => abgleichTour({ tour: unterwegs, stopps, zuladungen: [], belege: [], tausche: liste.map((t) => ({ ...t, zeit })) }, artikel, kontext, ist);
  const erst = lauf(tausche.slice(0, 1), []);
  assert.deepEqual(erst.zeilen.filter((z) => z.teil === 'tausch').map((z) => [z.art, z.grundText]), [['tausch', 'Tausch defekt'], ['tausch', 'Tausch defekt']]);
  assert.equal(+erst.wirksam.tausch, +zeit);
  const ist = erst.zeilen.map((z) => ({ grund: z.grundText, artikel_id: z.artikelId, artikel_nr: z.artikelNr, lager_ort_id: z.lagerOrtId, zustand: z.zustand, menge: z.menge }));
  assert.deepEqual(lauf(tausche.slice(0, 1), ist).zeilen, [], 'zweiter Lauf bucht nichts');
  assert.deepEqual(lauf(tausche, ist).zeilen.map((z) => [z.art, z.zustand, z.menge]), [['tausch', 'voll', -2], ['tausch', 'defekt', 2]]);
  const falsch = lauf([{ positionen: [{ artikel_nr: 'Z1', voll: 1, defekt: 0 }] }], []);
  assert.equal(falsch.stand, 'teilweise');
  assert.match(falsch.grund, /Tausch: Z1 ist keine Füllung/);
});

test('Tour mit Tausch: kein falscher Hinweis gegen die Fahrzeugansicht', () => {
  const x = abgleichTour({ tour, stopps, zuladungen: [], belege: [beleg], tausche }, artikel, kontext, []);
  assert.equal(x.stand, 'gebucht');
  assert.equal(x.grund, null);
});

test('Migration hängt nur neue Werte ans Ende der Auswahllisten', () => {
  const lies = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const liste = (sql, spalte) => new RegExp(`\\b${spalte}\\s+ENUM\\(([^)]*)\\)`).exec(sql)[1].split(',');
  const neu = lies('migration_wawi_zustand_defekt_734.sql'); const alt = lies('migration_wawi_lager_682.sql');
  const altArt = /art\s+ENUM\(('eingang'[^)]*)\)/.exec(alt)[1].split(',');
  assert.deepEqual(liste(neu, 'art'), [...altArt, "'tausch'"]);
  assert.deepEqual(liste(neu, 'zustand'), [...liste(alt, 'zustand'), "'defekt'"]);
});
