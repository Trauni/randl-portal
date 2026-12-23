/** #682: Lieferanten aus Lexware, Bestellvorschlag (alle Lager zusammen, auffüllen bis Mindest), Lagerort löschen. Ohne Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/utils/wawiEinkaufRegeln');

test('Lieferant aus Lexware-Kontakt: Firma oder Person, Nummer, archiviert = inaktiv', () => {
  assert.deepEqual(E.lieferantAusKontakt({ id: 'a-1', company: { name: 'Widmann GmbH' }, roles: { vendor: { number: 70012 } } }),
    { lexware_id: 'a-1', nummer: '70012', name: 'Widmann GmbH', aktiv: 1 });
  assert.equal(E.lieferantAusKontakt({ id: 'b', person: { firstName: 'Max', lastName: 'Huber' }, roles: { vendor: {} }, archived: true }).name, 'Max Huber');
  assert.equal(E.lieferantAusKontakt({ id: 'b', archived: true }).aktiv, 0);
});

const orte = [
  { id: 1, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-14' },
  { id: 2, name: 'Seeon', art: 'aussenlager', aktiv: 1, gezaehlt_am: '2026-12-14' },
  { id: 3, name: 'Tyczka', art: 'lieferant', aktiv: 1 },
  { id: 4, name: 'Neu', art: 'lager', aktiv: 1, gezaehlt_am: null },
];
const artikel = [
  { id: 10, artikel_nr: 'T035', bezeichnung: 'Acetylen 10 L', typ: 'F', aktiv: 1, bestand_fuehren: null, lieferant_id: 7, gruppe_id: null },
  { id: 11, artikel_nr: 'T036', bezeichnung: 'Acetylen 20 L', typ: 'F', aktiv: 1, bestand_fuehren: null, lieferant_id: 7, gruppe_id: null },
  { id: 12, artikel_nr: 'T037', bezeichnung: 'Acetylen 50 L', typ: 'F', aktiv: 1, bestand_fuehren: null, lieferant_id: 7, gruppe_id: null },
  { id: 13, artikel_nr: 'P1', bezeichnung: 'Propan', typ: 'F', aktiv: 1, bestand_fuehren: null, lieferant_id: 8, gruppe_id: null },
  { id: 14, artikel_nr: 'T038', bezeichnung: 'alt', typ: 'F', aktiv: 0, bestand_fuehren: null, lieferant_id: 7, gruppe_id: null },
];
const schwellen = {
  einzel: new Map([['10|1', { mindest: 2 }], ['11|1', { mindest: 2 }], ['11|2', { mindest: 1 }], ['12|4', { mindest: 3 }]]),
  gruppe: new Map(), gruppen: new Map(),
};
const bestand = new Map([['1|10', { voll: 1 }], ['2|10', { voll: 0 }], ['1|11', { voll: 2 }], ['2|11', { voll: 2 }], ['4|12', { voll: 5 }]]);
const reserviert = new Map([['2|11', 1]]);

test('Bestellvorschlag: alle Lager zusammen, Mindest summiert, auffüllen bis Mindest, ungezählte Lager zählen nicht', () => {
  const v = E.bestellVorschlag({ lieferantId: 7, artikel, orte, bestand, reserviert, schwellen });
  const z = Object.fromEntries(v.zeilen.map((x) => [x.artikelNr, x]));
  assert.deepEqual(Object.keys(z).sort(), ['T035', 'T036', 'T037']);         // nur Lieferant 7, nur aktive
  assert.deepEqual([z.T035.verfuegbar, z.T035.mindest, z.T035.fehlt, z.T035.vorschlag], [1, 2, 1, 1]);   // 2 haben, 1 da → 1
  assert.deepEqual([z.T036.verfuegbar, z.T036.mindest, z.T036.fehlt], [3, 3, 0]);                       // 2 + 2 − 1 reserviert
  assert.deepEqual([z.T037.verfuegbar, z.T037.mindest, z.T037.vorschlag], [0, 3, 3]);                   // Lager „Neu“ nicht gezählt
  assert.deepEqual(v.ungezaehlt, ['Neu']);
  assert.deepEqual(v.zeilen.map((x) => x.artikelNr), ['T035', 'T037', 'T036']);                          // fehlende zuerst
  assert.throws(() => E.bestellVorschlag({ lieferantId: null, artikel, orte, bestand, reserviert, schwellen }), /Lieferant fehlt/);
});

test('Lagerort löschen: nur ohne Buchungen, Inventuren, Reservierungen; Schwellen brauchen ein Ziel', () => {
  const widmann = { id: 8, name: 'Widmann', art: 'aussenlager', aktiv: 1 };
  const leer = { buchungen: 0, inventuren: 0, reservierungen: 0, schwellen: 0, standardLager: false };
  assert.equal(E.loeschHindernis(widmann, leer, null), null);
  assert.match(E.loeschHindernis(widmann, { ...leer, schwellen: 56 }, null), /56 Mindestbestände/);
  assert.equal(E.loeschHindernis(widmann, { ...leer, schwellen: 56 }, orte[0]), null);
  assert.equal(E.loeschHindernis(widmann, { ...leer, schwellen: 56 }, 'verwerfen'), null);
  assert.match(E.loeschHindernis(widmann, { ...leer, schwellen: 56 }, orte[2]), /kein aktives Lager/);
  assert.match(E.loeschHindernis(widmann, { ...leer, buchungen: 3 }, null), /nur deaktivieren/);
  assert.match(E.loeschHindernis(widmann, { ...leer, inventuren: 1 }, null), /nur deaktivieren/);
  assert.match(E.loeschHindernis(widmann, { ...leer, belege: 2 }, null), /2 Belegen vom PC.*nur deaktivieren/); // #724
  assert.match(E.loeschHindernis(widmann, { ...leer, standardLager: true }, null), /Standard-Lager/);
  assert.match(E.loeschHindernis({ id: 9, name: 'Beim Kunden', art: 'zaehler' }, leer, null), /Zähler/);
  assert.match(E.loeschHindernis(widmann, leer, widmann), /derselbe/);
});
