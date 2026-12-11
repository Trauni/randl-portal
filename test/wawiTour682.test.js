/** Warenwirtschaft (#682, PR 3): Abgleich der Touren (Ladung, Zuladung, Rückladung). Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sollAusTour, differenzTour, abgleichTour, ladebasisOrte, istGeladen, istAbgeladen } = require('../src/utils/wawiTourRegeln');
const { kontextAus, abgleichBeleg } = require('../src/utils/wawiAbgleichRegeln');

const artikel = {
  7801100: { id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200', bezeichnung: 'Propan 11 kg' },
  7801200: { id: 2, artikel_nr: '7801200', typ: 'P', bezeichnung: 'Pfand 11 kg' },
  Z1: { id: 5, artikel_nr: 'Z1', typ: 'Z' },
  VERS: { id: 6, artikel_nr: 'VERS', typ: 'D' },
};
const ORTE = [
  { id: 10, schluessel: 'ladebasis-3', name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
  { id: 11, schluessel: 'ladebasis-4', name: 'Seeon', art: 'lager', ladebasis_id: 4, aktiv: 1, gezaehlt_am: null },
  { id: 20, schluessel: 'fz-1', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
  { id: 30, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
];
const kontext = { ...kontextAus(ORTE), ladebasisOrte: ladebasisOrte(ORTE) };
const tour = (x = {}) => ({ id: 5, datum: '2026-12-11', status: 'unterwegs', fahrzeug: 'RO-DR 101', ladebasis_id: 3, gestartet_am: '2026-12-11 07:00:00', buero_check_am: null, ...x });
const stopps = [
  { status: 'beliefert', positionen: [{ artikel_nr: '7801100', soll_menge: '4.00' }, { artikel_nr: 'Z1', soll_menge: '1.00' }, { artikel_nr: 'VERS', soll_menge: '1.00' }] },
  { status: 'storniert', positionen: [{ artikel_nr: '7801100', soll_menge: '9.00' }] },
  { status: 'offen', positionen: [{ artikel_nr: '7801100', soll_menge: '2.00' }] },
];
const zuladung = (zugeladen, leergutAb, zeit = '2026-12-11 11:00:00') => ({ uuid: `z${zeit}`, geraet_zeit: zeit, payload: JSON.stringify({ positionen: [{ artikelId: '7801100', zugeladen, leergutAb }] }) });
const ls = (geliefert, leergut, x = {}) => ({ ls_nummer: `LS-T1-${geliefert}${leergut}`, belegart: 'LS', tour_id: 5, kunde_nr: '100', erstellt_am: '2026-12-11 09:00:00', storniert_am: null, korrigiert_am: null,
  positionen: [{ artikel_nr: '7801100', geliefert: String(geliefert), leergut: String(leergut), geliefert_korr: null, leergut_korr: null }], ...x });
const kurz = (zeilen) => zeilen.map((z) => `${z.teil} ${z.artikelNr}@${z.lagerOrtId} ${z.zustand} ${z.menge}`).sort();
const amFahrzeug = (zeilen) => zeilen.filter((z) => z.lagerOrtId === 20).reduce((n, z) => n + z.menge, 0);

/** Journal im Speicher: Tour-Zeilen mit Teil im Grund, Beleg-Zeilen getrennt. */
function journal() {
  const tourZeilen = []; const belegZeilen = [];
  return {
    tour: (zeilen) => tourZeilen.push(...zeilen),
    beleg: (zeilen) => belegZeilen.push(...zeilen),
    istTour: () => {
      const m = new Map();
      for (const z of tourZeilen) {
        const grund = { ladung: 'Ladung', zuladung: 'Zuladung', rueckladung: 'Rückladung' }[z.teil];
        const k = `${grund}|${z.artikelId}|${z.lagerOrtId}|${z.zustand}`;
        const r = m.get(k) || { grund, artikel_id: z.artikelId, artikel_nr: z.artikelNr, lager_ort_id: z.lagerOrtId, zustand: z.zustand, menge: 0 };
        r.menge += z.menge; m.set(k, r);
      }
      return [...m.values()];
    },
    fahrzeug: () => [...tourZeilen, ...belegZeilen].filter((z) => z.lagerOrtId === 20).reduce((m, z) => { const k = `${z.artikelNr} ${z.zustand}`; m[k] = (m[k] || 0) + z.menge; return m; }, {}),
  };
}

test('Ladung erst ab „unterwegs“; storniert nur nach dem Start', () => {
  assert.equal(istGeladen(tour({ status: 'freigegeben' })), false);
  assert.equal(istGeladen(tour({ status: 'beendet' })), true);
  assert.equal(istGeladen(tour({ status: 'storniert', gestartet_am: null })), false);
  assert.equal(istAbgeladen(tour({ status: 'storniert' })), true);
  assert.deepEqual(sollAusTour({ tour: tour({ status: 'entwurf' }), stopps }, artikel, kontext).zeilen, []);
});

test('Ladung: Soll der nicht stornierten Stopps von der Ladebasis aufs Fahrzeug; Zubehör als Stück, Dienstleistung nie', () => {
  const s = sollAusTour({ tour: tour(), stopps, zuladungen: [], belege: [] }, artikel, kontext);
  assert.deepEqual(kurz(s.zeilen), [
    'ladung 7801100@10 voll -6', 'ladung 7801100@20 voll 6',
    'ladung Z1@10 stueck -1', 'ladung Z1@20 stueck 1',
  ]);
});

test('Zuladung: voll Basis → Fahrzeug, abgegebenes Leergut Fahrzeug → Basis am Pfandartikel', () => {
  const s = sollAusTour({ tour: tour(), stopps: [], zuladungen: [zuladung(3, 2), zuladung(1, 0, '2026-12-11 12:00:00')], belege: [] }, artikel, kontext);
  assert.deepEqual(kurz(s.zeilen), [
    'zuladung 7801100@10 voll -4', 'zuladung 7801100@20 voll 4',
    'zuladung 7801200@10 leer 2', 'zuladung 7801200@20 leer -2',
  ]);
});

test('fehlende Zuordnung: übersprungen mit Grund', () => {
  const grund = (t) => abgleichTour({ tour: t, stopps, zuladungen: [], belege: [] }, artikel, kontext, []).grund;
  assert.match(grund(tour({ fahrzeug: null })), /Tour ohne Fahrzeug/);
  assert.match(grund(tour({ fahrzeug: 'XY 1' })), /keinem Lagerort/);
  assert.match(grund(tour({ ladebasis_id: null })), /ohne Ladebasis/);
  assert.match(grund(tour({ ladebasis_id: 9 })), /Ladebasis 9 hat keinen Lagerort/);
  assert.match(grund(tour({ ladebasis_id: 4 })), /Seeon ist noch nicht gezählt/);
  assert.equal(abgleichTour({ tour: tour({ fahrzeug: null }), stopps }, artikel, kontext, []).stand, 'uebersprungen');
});

test('ganze Tour mit Lieferscheinen: nach dem Büro-Check ist das Fahrzeug null und die Rückladung stimmt mit rechneBestand', () => {
  const j = journal();
  const belege = [ls(3, 2), ls(2, 2)];
  const zu = [zuladung(2, 3)];
  // Unterwegs: Ladung und Zuladung, Lieferscheine über den Beleg-Abgleich
  let r = abgleichTour({ tour: tour(), stopps, zuladungen: zu, belege }, artikel, kontext, j.istTour());
  assert.equal(r.stand, 'gebucht');
  j.tour(r.zeilen);
  for (const b of belege) j.beleg(abgleichBeleg({ beleg: { ...b, fahrzeug: 'RO-DR 101' }, positionen: b.positionen, artikel, kontext, ist: [] }).zeilen);
  // geladen 6 + 2, geliefert 5 → 3 voll; Leergut 4 auf, 3 abgegeben → 1 leer
  assert.deepEqual(j.fahrzeug(), { '7801100 voll': 3, '7801200 leer': 1, 'Z1 stueck': 1 });

  // Büro-Check
  const t = tour({ status: 'beendet', buero_check_am: '2026-12-11 17:00:00' });
  r = abgleichTour({ tour: t, stopps, zuladungen: zu, belege }, artikel, kontext, j.istTour());
  assert.equal(r.grund, null, 'kein Unterschied zu rechneBestand');
  assert.equal(r.wirksam.rueckladung, '2026-12-11 17:00:00');
  assert.ok(r.zeilen.every((z) => z.teil === 'rueckladung' && z.art === 'umlagerung'));
  j.tour(r.zeilen);
  assert.ok(Object.values(j.fahrzeug()).every((v) => v === 0), JSON.stringify(j.fahrzeug()));

  // Zweiter Lauf bucht nichts
  assert.deepEqual(abgleichTour({ tour: t, stopps, zuladungen: zu, belege }, artikel, kontext, j.istTour()).zeilen, []);

  // Büro-Check gelöscht: Rückladung wird zurückgebucht, als Korrektur
  const zurueck = abgleichTour({ tour: tour({ status: 'beendet' }), stopps, zuladungen: zu, belege }, artikel, kontext, j.istTour());
  assert.ok(zurueck.zeilen.length && zurueck.zeilen.every((z) => z.teil === 'rueckladung' && z.art === 'korrektur'));
  j.tour(zurueck.zeilen);
  assert.deepEqual(j.fahrzeug(), { '7801100 voll': 3, '7801200 leer': 1, 'Z1 stueck': 1 });
});

test('mehr geliefert als geladen: Fahrzeug trotzdem null, Hinweis auf Unterschied zur Fahrzeugansicht', () => {
  const t = tour({ status: 'beendet', buero_check_am: '2026-12-11 17:00:00' });
  const r = abgleichTour({ tour: t, stopps: [{ status: 'beliefert', positionen: [{ artikel_nr: '7801100', soll_menge: '1' }] }], zuladungen: [], belege: [ls(3, 0)] }, artikel, kontext, []);
  // geladen 1, geliefert 3: am Fahrzeug −2, die Rückladung gleicht das aus (Fahrzeugansicht kappt auf 0)
  assert.deepEqual(kurz(r.zeilen.filter((z) => z.teil === 'rueckladung')), ['rueckladung 7801100@10 voll -2', 'rueckladung 7801100@20 voll 2']);
  assert.match(r.grund, /7801100 voll: Rückladung -2, Fahrzeugansicht 0/);
});

test('nach dem Start storniert: alles zurück zur Ladebasis, Fahrzeug null', () => {
  const r = abgleichTour({ tour: tour({ status: 'storniert' }), stopps, zuladungen: [], belege: [] }, artikel, kontext, []);
  assert.equal(amFahrzeug(r.zeilen), 0);
  assert.equal(r.zeilen.filter((z) => z.teil === 'rueckladung').length, 4);
});

test('Stopp unterwegs storniert: Ladung wird als Korrektur nachgezogen', () => {
  const j = journal();
  j.tour(abgleichTour({ tour: tour(), stopps, zuladungen: [], belege: [] }, artikel, kontext, []).zeilen);
  const neu = stopps.map((s, i) => (i === 2 ? { ...s, status: 'storniert' } : s));
  const r = abgleichTour({ tour: tour(), stopps: neu, zuladungen: [], belege: [] }, artikel, kontext, j.istTour(), new Date('2026-12-11T12:00:00'));
  assert.deepEqual(kurz(r.zeilen), ['ladung 7801100@10 voll 2', 'ladung 7801100@20 voll -2']);
  assert.ok(r.zeilen.every((z) => z.art === 'korrektur'));
});

test('Tour vor der Zählung des Fahrzeugs gestartet: nichts buchen', () => {
  const r = abgleichTour({ tour: tour({ gestartet_am: '2026-11-30 07:00:00' }), stopps, zuladungen: [], belege: [] }, artikel, kontext, []);
  assert.deepEqual(r.zeilen, []);
  assert.match(r.grund, /vor der Zählung/);
});

test('Artikel nicht im Stamm: Rest wird gebucht, Tour bleibt „teilweise“', () => {
  const r = abgleichTour({ tour: tour(), stopps: [{ status: 'offen', positionen: [{ artikel_nr: 'NEU', soll_menge: '1' }, { artikel_nr: '7801100', soll_menge: '1' }] }], zuladungen: [], belege: [] }, artikel, kontext, []);
  assert.equal(r.stand, 'teilweise');
  assert.match(r.grund, /NEU nicht im Stamm/);
  assert.equal(r.zeilen.length, 2);
});

test('differenzTour: Teil kommt aus dem Grund der Journalzeile', () => {
  const soll = [{ teil: 'ladung', artikelId: 1, artikelNr: 'A', lagerOrtId: 20, zustand: 'voll', menge: 5 }];
  const ist = [{ grund: 'Ladung', artikel_id: 1, artikel_nr: 'A', lager_ort_id: 20, zustand: 'voll', menge: '3.00' }];
  assert.deepEqual(differenzTour(soll, ist), [{ teil: 'ladung', artikelId: 1, artikelNr: 'A', lagerOrtId: 20, zustand: 'voll', menge: 2 }]);
});
