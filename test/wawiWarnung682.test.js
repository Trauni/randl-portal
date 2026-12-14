/** Warenwirtschaft (#682, PR 5): Schwellen, Minderbestand, Pflegeliste. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../src/utils/wawiWarnRegeln');

// Sparte Gas (1) > Gruppe Propan (2); Sparte Zelt (3)
const gruppen = new Map([[1, { id: 1, parent_id: null, name: 'Gashandel' }], [2, { id: 2, parent_id: 1, name: 'Propan' }], [3, { id: 3, parent_id: null, name: 'Zeltverleih' }]]);
const schw = (einzel = [], gruppe = []) => ({
  einzel: new Map(einzel.map((r) => [`${r.artikel_id}|${r.lager_ort_id}`, r])),
  gruppe: new Map(gruppe.map((r) => [`${r.gruppe_id}|${r.lager_ort_id}`, r])),
  gruppen,
});
const A = { id: 1, artikel_nr: '7801100', typ: 'F', gruppe_id: 2, aktiv: 1, bestand_fuehren: null };

test('Schwelle: Einzelwert vor Gruppe vor Sparte, Feld für Feld; anderer Ort zählt nicht', () => {
  const s = schw([{ artikel_id: 1, lager_ort_id: 10, mindest: '5.00', melde: null }], [
    { gruppe_id: 2, lager_ort_id: 10, mindest: '3', melde: '8' },
    { gruppe_id: 1, lager_ort_id: 10, mindest: '1', melde: '2' },
    { gruppe_id: 1, lager_ort_id: 11, mindest: '9', melde: '9' },
  ]);
  assert.deepEqual(W.schwelleFuer(A, 10, s), { mindest: 5, melde: 8, herkunft: { mindest: 'artikel', melde: 'gruppe' } });
  assert.deepEqual(W.schwelleFuer({ ...A, gruppe_id: null }, 10, s), { mindest: 5, melde: null, herkunft: { mindest: 'artikel', melde: null } });
  assert.equal(W.schwelleFuer({ ...A, id: 2, gruppe_id: 3 }, 10, s), null);
  assert.equal(W.schwelleFuer({ ...A, id: 2 }, 11, s).mindest, 9, 'Sparte vererbt nach unten');
});

test('Stufe: unter Mindest, am oder unter Melde, sonst nichts', () => {
  const s = { mindest: 5, melde: 10 };
  assert.equal(W.stufeFuer(4, s), 'mindest');
  assert.equal(W.stufeFuer(5, s), 'melde');
  assert.equal(W.stufeFuer(10, s), 'melde');
  assert.equal(W.stufeFuer(10.5, s), null);
  assert.equal(W.stufeFuer(-1, { mindest: 0, melde: null }), 'mindest');
  assert.equal(W.stufeFuer(0, { mindest: 0, melde: null }), null);
});

test('Stand: gegen verfügbar (Bestand im Zustand minus reserviert); ungezählter Ort und Artikel ohne Bestand fallen weg', () => {
  const orte = [
    { id: 10, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-01' },
    { id: 11, name: 'Seeon', art: 'lager', aktiv: 1, gezaehlt_am: null },
    { id: 12, name: 'Rimsting', art: 'lieferant', aktiv: 1, gezaehlt_am: null },
  ];
  const artikel = [A, { id: 2, artikel_nr: '7801200', typ: 'P', gruppe_id: 2, aktiv: 1 }, { id: 3, artikel_nr: 'V1', typ: 'D', gruppe_id: 2, aktiv: 1 }];
  const s = schw([], [{ gruppe_id: 2, lager_ort_id: 10, mindest: '5', melde: '10' }, { gruppe_id: 2, lager_ort_id: 11, mindest: '5', melde: '10' }]);
  const stand = W.standMitSchwelle({
    artikel, orte, schwellen: s,
    bestand: new Map([['10|1', { voll: 12, leer: 30, stueck: 0 }], ['10|2', { voll: 0, leer: 4, stueck: 0 }]]),
    reserviert: new Map([['10|1', 3]]),
  });
  assert.deepEqual(stand.map((x) => `${x.artikelNr}@${x.ortId} ${x.verfuegbar} ${x.stufe}`), ['7801100@10 9 melde', '7801200@10 4 mindest']);
});

test('Warnplan: neu, Stufe hoch (neue Meldung), runter (still), erledigt; wiederholt = nichts', () => {
  const stand = [
    { artikelId: 1, ortId: 10, stufe: 'melde' },
    { artikelId: 2, ortId: 10, stufe: 'mindest' },
    { artikelId: 3, ortId: 10, stufe: 'melde' },
    { artikelId: 4, ortId: 10, stufe: null },
    { artikelId: 6, ortId: 10, stufe: 'mindest' },
  ];
  const offene = [
    { id: 20, artikel_id: 2, lager_ort_id: 10, stufe: 'melde' },
    { id: 30, artikel_id: 3, lager_ort_id: 10, stufe: 'mindest' },
    { id: 40, artikel_id: 4, lager_ort_id: 10, stufe: 'melde' },
    { id: 50, artikel_id: 5, lager_ort_id: 10, stufe: 'melde' },     // Schwelle entfernt
    { id: 60, artikel_id: 6, lager_ort_id: 10, stufe: 'mindest' },   // unverändert
  ];
  const p = W.warnPlan(stand, offene);
  assert.deepEqual(p.neu.map((s) => s.artikelId), [1]);
  assert.deepEqual(p.hoch.map((h) => h.id), [20]);
  assert.deepEqual(p.runter.map((h) => h.id), [30]);
  assert.deepEqual(p.erledigt.sort(), [40, 50]);
});

test('Empfänger nach Sparte, Text der Mitteilung', () => {
  assert.equal(W.spartenBereich(W.sparteVon(2, gruppen)?.name), 'gashandel');
  assert.equal(W.spartenBereich(W.sparteVon(3, gruppen)?.name), 'zeltverleih');
  assert.equal(W.spartenBereich(W.sparteVon(null, gruppen)?.name), 'lager.buchen');
  const t = W.warnText({ artikelNr: '7801100', stufe: 'mindest', verfuegbar: 3, mindest: 5 }, 'Propan 11 kg', 'Hemhof');
  assert.equal(t.titel, 'Nachbestellen, unter Mindestbestand: 7801100');
  assert.equal(t.text, 'Propan 11 kg · Hemhof: verfügbar 3 (Mindest 5)');
});

test('Pflege: Pfand- und Nutzungsflaschen ohne Leergewicht; Füllungen brauchen keins; 0 gilt als gepflegt', () => {
  assert.equal(W.fehltLeergewicht({ aktiv: 1, typ: 'P', leergewicht_kg: null }), true);
  assert.equal(W.fehltLeergewicht({ aktiv: 1, typ: 'S', leergewicht_kg: null }), true);
  assert.equal(W.fehltLeergewicht({ aktiv: 1, typ: 'F', leergewicht_kg: null }), false);
  assert.equal(W.fehltLeergewicht({ aktiv: 1, typ: 'P', leergewicht_kg: '0.00' }), false);
  assert.equal(W.fehltLeergewicht({ aktiv: 1, typ: 'Z', leergewicht_kg: null }), false);
  assert.equal(W.fehltLeergewicht({ aktiv: 0, typ: 'P', leergewicht_kg: null }), false);
});

test('Schwelle eingeben: leer = keine, Komma, Melde nicht unter Mindest, Artikel oder Gruppe', () => {
  assert.deepEqual(W.pruefeSchwelle({ artikel_id: '1', lager_ort_id: '10', mindest: '2,5', melde: '' }), { artikelId: 1, gruppeId: null, lagerOrtId: 10, mindest: 2.5, melde: null });
  assert.throws(() => W.pruefeSchwelle({ gruppe_id: 2, lager_ort_id: 10, mindest: 5, melde: 3 }), /nicht unter/);
  assert.throws(() => W.pruefeSchwelle({ artikel_id: 1, gruppe_id: 2, lager_ort_id: 10 }), /Artikel oder Gruppe/);
  assert.throws(() => W.pruefeSchwelle({ artikel_id: 1, lager_ort_id: 10, mindest: -1 }), /ab 0/);
});
