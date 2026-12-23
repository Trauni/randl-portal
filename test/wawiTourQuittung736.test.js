/** Warenwirtschaft (#736): Quittung von der Tour geht vom Fahrzeug ab, die Rückladung rechnet mit. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { abgleichBeleg, kontextAus } = require('../src/utils/wawiAbgleichRegeln');
const { abgleichTour, ladebasisOrte, TEILE } = require('../src/utils/wawiTourRegeln');

const artikel = {
  F11: { id: 1, artikel_nr: 'F11', typ: 'F', pfand_artikel_nr: 'P11' },
  P11: { id: 2, artikel_nr: 'P11', typ: 'P' },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z' },
};
const HEMHOF = 10; const SEEON = 11; const FZ = 20; const KUNDE = 30;
const gezaehlt = '2026-12-01 08:00:00';
const ORTE = [
  { id: HEMHOF, schluessel: 'l3', name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: gezaehlt },
  { id: SEEON, schluessel: 'l4', name: 'Seeon', art: 'lager', ladebasis_id: 4, aktiv: 1, gezaehlt_am: gezaehlt },
  { id: FZ, schluessel: 'fz', name: 'Sprinter', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: gezaehlt },
  { id: KUNDE, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
];
const kontext = { ...kontextAus(ORTE, { standardLagerId: String(HEMHOF) }), ladebasisOrte: ladebasisOrte(ORTE) };

const beleg = (nr, geliefert, leergut, x = {}) => ({ ls_nummer: nr, belegart: nr.slice(0, 2), geraet_id: 1, geraet_rolle: 'tablet', tour_id: 5, kunde_nr: '100',
  erstellt_am: '2026-12-29 09:00:00', storniert_am: null, korrigiert_am: null, positionen: [{ artikel_nr: 'F11', geliefert, leergut }], ...x });

/** Kleine Welt: Journal, Tour, Belege. lauf() macht dasselbe wie der Abgleich jede Minute. */
function welt({ basis, soll = 5, belege, journal = [] }) {
  const w = {
    journal, belege,
    tour: { id: 5, datum: '2026-12-29', status: 'unterwegs', fahrzeug: 'RO-DR 101', ladebasis_id: basis === SEEON ? 4 : 3, gestartet_am: '2026-12-29 07:00:00', buero_check_am: null },
    stopps: [{ status: 'beliefert', positionen: [{ artikel_nr: 'F11', soll_menge: soll }] }],
    ist: (filter, grund) => {
      const m = new Map();
      for (const z of w.journal.filter(filter)) {
        const k = [grund ? z.grund : '', z.artikelId, z.lagerOrtId, z.zustand, z.kundeNr || ''].join('|');
        const r = m.get(k) || { grund: z.grund, artikel_id: z.artikelId, artikel_nr: z.artikelNr, lager_ort_id: z.lagerOrtId, zustand: z.zustand, kunde_nr: z.kundeNr || null, menge: 0 };
        r.menge += z.menge; m.set(k, r);
      }
      return [...m.values()];
    },
    lauf: () => {
      let n = 0;
      for (const b of w.belege) {
        if (b.abgehakt) continue;   // Fingerabdruck gleich, Stand „gebucht“: Der Lauf sieht ihn nicht mehr an
        const r = abgleichBeleg({ beleg: { ...b, fahrzeug: b.tour_id ? w.tour.fahrzeug : null }, positionen: b.positionen, artikel, kontext, ist: w.ist((z) => z.ref === b.ls_nummer) });
        b.grund = r.grund; n += r.zeilen.length;
        w.journal.push(...r.zeilen.map((z) => ({ ...z, ref: b.ls_nummer })));
      }
      const daten = { tour: w.tour, stopps: w.stopps, zuladungen: [], belege: w.belege.filter((b) => b.tour_id === 5).map((b) => ({ ...b, ist: w.ist((z) => z.ref === b.ls_nummer) })) };
      const t = abgleichTour(daten, artikel, kontext, w.ist((z) => z.ref === 'tour', true));
      w.hinweis = t.grund; n += t.zeilen.length;
      w.journal.push(...t.zeilen.map((z) => ({ ...z, grund: TEILE[z.teil], ref: 'tour' })));
      return n;
    },
    check: () => { w.tour = { ...w.tour, status: 'beendet', buero_check_am: '2026-12-29 17:00:00' }; },
    bestand: (ort) => ['F11 voll', 'P11 leer'].map((k) => w.journal.filter((z) => z.lagerOrtId === ort && `${z.artikelNr} ${z.zustand}` === k).reduce((n, z) => n + z.menge, 0)),
  };
  return w;
}

for (const [name, basis, anderes] of [['Ladebasis = Standard-Lager', HEMHOF, SEEON], ['andere Ladebasis', SEEON, HEMHOF]]) {
  test(`Lieferschein und Quittung auf derselben Tour, ${name}: jede Flasche geht genau einmal ab`, () => {
    // geladen 5, Lieferschein 2 (2 leer zurück), Quittung 1 (1 leer zurück) → 2 voll und 3 leer kommen heim
    const w = welt({ basis, belege: [beleg('LS-T1-0001', 2, 2), beleg('BV-T1-0001', 1, 1)] });
    w.lauf();
    assert.deepEqual(w.bestand(FZ), [2, 3], 'unterwegs: Rest auf dem Fahrzeug');
    assert.deepEqual(w.bestand(basis), [-5, 0]);
    w.check(); w.lauf();
    assert.deepEqual(w.bestand(FZ), [0, 0]);
    assert.deepEqual(w.bestand(basis), [-3, 3], 'drei verkauft, drei Leere zurück');
    assert.deepEqual(w.bestand(anderes), [0, 0], 'das andere Lager bleibt unberührt');
    assert.equal(w.hinweis, null);
    assert.deepEqual(w.bestand(KUNDE), [0, 0], 'Quittung zählt nicht beim Kunden');
    assert.equal(w.lauf(), 0, 'zweiter Lauf bucht nichts');
  });

  for (const nr of ['BV-T1-0001', 'LS-T1-0001']) {
    for (const wann of ['vor', 'nach']) {
      test(`Storno ${nr.slice(0, 2)} ${wann} dem Büro-Check, ${name}: Ware ist wieder an der Ladebasis`, () => {
        const w = welt({ basis, belege: [beleg('LS-T1-0001', 2, 2), beleg('BV-T1-0001', 1, 1)] });
        w.lauf();
        if (wann === 'nach') { w.check(); w.lauf(); }
        w.belege.find((b) => b.ls_nummer === nr).storniert_am = '2026-12-29 18:00:00';
        w.lauf();
        if (wann === 'vor') { w.check(); w.lauf(); }
        const rest = nr.startsWith('BV') ? 2 : 1;   // was der andere Beleg verkauft hat
        assert.deepEqual(w.bestand(FZ), [0, 0]);
        assert.deepEqual(w.bestand(basis), [-rest, rest]);
        assert.deepEqual(w.bestand(anderes), [0, 0]);
        assert.equal(w.lauf(), 0);
      });
    }
  }

  test(`Quittung kommt erst nach dem Büro-Check an, ${name}`, () => {
    const w = welt({ basis, belege: [] });
    w.lauf(); w.check(); w.lauf();
    assert.deepEqual(w.bestand(basis), [0, 0], 'ohne Beleg kommt alles zurück');
    w.belege.push(beleg('BV-T1-0001', 1, 1));
    w.lauf();
    assert.deepEqual([w.bestand(FZ), w.bestand(basis), w.bestand(anderes)], [[0, 0], [-1, 1], [0, 0]]);
  });

  test(`vor der Umstellung am Standard-Lager gebucht, ${name}: Beleg und Rückladung bleiben, wie sie sind`, () => {
    const alt = [['F11', 1, 'voll', -1], ['P11', 2, 'leer', 1]].map(([artikelNr, artikelId, zustand, menge]) => ({ artikelNr, artikelId, zustand, menge, lagerOrtId: HEMHOF, ref: 'BV-T1-0001' }));
    const w = welt({ basis, belege: [beleg('LS-T1-0001', 2, 2), beleg('BV-T1-0001', 1, 1)], journal: alt });
    w.lauf(); w.check(); w.lauf();
    assert.deepEqual(w.bestand(FZ), [0, 0]);
    const summe = [0, 1].map((i) => w.bestand(HEMHOF)[i] + w.bestand(SEEON)[i]);
    assert.deepEqual(summe, [-3, 3], 'in Summe geht jede Flasche genau einmal ab');
    if (basis === HEMHOF) assert.equal(w.hinweis, null);
    else assert.match(w.hinweis, /BV-T1-0001 ist noch von Hemhof abgebucht statt vom Fahrzeug, Bestand dort und an Seeon prüfen/);
    // Storno danach: auch die alte Buchung geht vollständig zurück
    w.belege[1].storniert_am = '2026-12-29 18:00:00';
    w.lauf(); w.lauf();
    assert.deepEqual([w.bestand(FZ), [0, 1].map((i) => w.bestand(HEMHOF)[i] + w.bestand(SEEON)[i])], [[0, 0], [-2, 2]]);
  });
}

for (const wann of ['vor', 'nach']) {
  test(`vor der Umstellung ohne Buchung abgehakt (Lager inzwischen gezählt), Büro-Check ${wann} dem Einspielen: Rückladung lässt sie aus`, () => {
    const b = beleg('BV-T1-0001', 1, 1, { abgehakt: true, grund: 'vor der Zählung von Hemhof, dort schon enthalten' });
    const w = welt({ basis: HEMHOF, belege: [b] });
    if (wann === 'vor') {   // so hat der alte Code die ganze Tour gebucht: 5 hin, 5 zurück
      for (const [grund, m] of [['Ladung', 1], ['Rückladung', -1]]) for (const [ort, v] of [[HEMHOF, -5], [FZ, 5]]) {
        w.journal.push({ artikelId: 1, artikelNr: 'F11', lagerOrtId: ort, zustand: 'voll', menge: v * m, grund, ref: 'tour' });
      }
      w.check();
      assert.equal(w.lauf(), 0, 'eine fertige Tour wird nicht umgebucht');
    } else { w.lauf(); w.check(); w.lauf(); }
    assert.deepEqual([w.bestand(FZ), w.bestand(HEMHOF)], [[0, 0], [0, 0]]);
    assert.equal(w.hinweis, null);
  });
}

test('ohne Buchung abgehakt, danach Fahrzeug der Tour gewechselt: Der Beleg wird neu geprüft und bleibt trotzdem alt', () => {
  const b = beleg('BV-T1-0001', 1, 1, { grund: 'vor der Zählung von Hemhof, dort schon enthalten' });
  const gez = new Map(kontext.orteNachId).set(HEMHOF, { ...ORTE[0], gezaehlt_am: '2026-12-29 12:00:00' });
  const r = abgleichBeleg({ beleg: { ...b, fahrzeug: 'RO-DR 101' }, positionen: b.positionen, artikel, kontext: { ...kontext, orteNachId: gez }, ist: [] });
  assert.deepEqual([r.zeilen, r.stand, r.grund], [[], 'gebucht', b.grund]);
});

test('Fahrzeug nach der Quittung gezählt: der gleiche Vermerk am Fahrzeug nimmt sie nicht aus der Rückladung', () => {
  const b = beleg('BV-T1-0001', 1, 1, { abgehakt: true, grund: 'vor der Zählung von Sprinter, dort schon enthalten' });
  const w = welt({ basis: HEMHOF, belege: [b] });
  w.lauf();
  // gezählt: 4 voll, 1 leer (Zeilen der Zählung)
  w.journal.push({ artikelId: 1, artikelNr: 'F11', lagerOrtId: FZ, zustand: 'voll', menge: -1, ref: 'inventur' }, { artikelId: 2, artikelNr: 'P11', lagerOrtId: FZ, zustand: 'leer', menge: 1, ref: 'inventur' });
  w.check(); w.lauf();
  assert.deepEqual([w.bestand(FZ), w.bestand(HEMHOF)], [[0, 0], [-1, 1]]);
});

test('Barverkauf am Lager-Tablet und am PC: weiter vom Lager, die Tour merkt nichts davon', () => {
  const amTablet = { ...beleg('BV-L1-0001', 1, 1), tour_id: null, geraet_rolle: 'lager' };
  const amPc = { ...beleg('BV-BUERO-0001', 1, 0), tour_id: null, geraet_rolle: 'buero', lager_ort_id: SEEON };
  const w = welt({ basis: HEMHOF, soll: 2, belege: [amTablet, amPc] });
  w.lauf(); w.check(); w.lauf();
  assert.deepEqual([w.bestand(FZ), w.bestand(HEMHOF), w.bestand(SEEON)], [[0, 0], [-1, 1], [-1, 0]]);
});

test('Quittung vom Fahrer-Gerät ohne bekannte Tour: nicht vom Standard-Lager, sondern gemeldet wie ein Lieferschein', () => {
  const w = welt({ basis: HEMHOF, belege: [{ ...beleg('BV-T1-0009', 1, 1), tour_id: null }] });
  w.lauf();
  assert.match(w.belege[0].grund, /Quittung ohne Tour/);
  assert.equal(w.journal.filter((z) => z.ref === 'BV-T1-0009').length, 0);
});

test('mehr verkauft als geladen und Zubehör auf der Quittung: Fahrzeug nach dem Büro-Check null', () => {
  const b = beleg('BV-T1-0001', 3, 0); b.positionen.push({ artikel_nr: 'Z1', geliefert: 2, leergut: 0 });
  const w = welt({ basis: SEEON, soll: 1, belege: [b] });
  w.lauf(); w.check(); w.lauf();
  const summe = (ort) => w.journal.filter((z) => z.lagerOrtId === ort).reduce((n, z) => n + z.menge, 0);
  assert.deepEqual([summe(FZ), summe(SEEON), summe(HEMHOF)], [0, -5, 0]);
});
