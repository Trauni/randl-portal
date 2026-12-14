/** #682: „Bestand führen je Typ“ als Einstellung; Pfand ohne Bestand zählt kein Leergut. Ohne Datenbank. */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const r = require('../src/utils/wawiRegeln');
const { sollAusBeleg, kontextAus } = require('../src/utils/wawiAbgleichRegeln');

afterEach(() => r.setzeTypenMitBestand(null));

const artikel = {
  F1: { id: 1, artikel_nr: 'F1', typ: 'F', pfand_artikel_nr: 'P1', bestand_fuehren: null },
  P1: { id: 2, artikel_nr: 'P1', typ: 'P', bestand_fuehren: null },
  Z1: { id: 3, artikel_nr: 'Z1', typ: 'Z', bestand_fuehren: null },
};
const orte = { 10: { id: 10, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: '2026-12-11' }, 13: { id: 13, name: 'Beim Füllen', art: 'zaehler', aktiv: 1 } };
const kurz = (zeilen) => zeilen.map((z) => `${z.artikelNr}@${z.lagerOrtId} ${z.zustand} ${z.menge}`).sort();

test('Standard F,P,S,Z; Einstellung ersetzt die Typen, eigene Angabe am Artikel geht vor', () => {
  assert.equal(r.fuehrtBestand({ typ: 'P' }), true);
  r.setzeTypenMitBestand('F,S,Z');
  assert.equal(r.fuehrtBestand({ typ: 'P' }), false);
  assert.equal(r.fuehrtBestand({ typ: 'P', bestand_fuehren: 1 }), true);
  assert.equal(r.fuehrtBestand({ typ: 'F' }), true);
  r.setzeTypenMitBestand('');
  assert.equal(r.fuehrtBestand({ typ: 'F' }), false);
  r.setzeTypenMitBestand(null);
  assert.equal(r.fuehrtBestand({ typ: 'P' }), true);
});

test('Schalter bestand_typen: prüft Typen, sortiert, Standard F,P,S,Z', () => {
  assert.equal(r.pruefeSchalter('bestand_typen', 'z, f,S'), 'F,S,Z');
  assert.equal(r.pruefeSchalter('bestand_typen', ''), '');
  assert.throws(() => r.pruefeSchalter('bestand_typen', 'F,X'), /Typen/);
  assert.equal(r.wirksameSchalter([]).werte.bestand_typen, 'F,P,S,Z');
  assert.equal(r.wirksameSchalter([], { aus: true }).werte.bestand_typen, 'F,P,S,Z');
});

test('Pfand ohne Bestand: Buchung von Hand bucht nur voll, kein Leergut', () => {
  const e = { art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: 'F1', menge1: 20, menge2: 18 }] };
  assert.deepEqual(kurz(r.zeilenAusBuchung(e, artikel, orte, { fuellenOrtId: 13 })), ['F1@10 voll 20', 'P1@10 leer -18', 'P1@13 leer 18']);
  r.setzeTypenMitBestand('F,S,Z');
  assert.deepEqual(kurz(r.zeilenAusBuchung(e, artikel, orte, { fuellenOrtId: 13 })), ['F1@10 voll 20']);
  assert.throws(() => r.zeilenAusBuchung({ art: 'abgang', lagerOrtId: 10, positionen: [{ artikelNr: 'P1', menge1: 1 }] }, artikel, orte), /führt keinen Bestand/);
});

test('Pfand ohne Bestand: Lieferschein bucht kein Leergut', () => {
  const kontext = kontextAus([
    { id: 20, schluessel: 'fz-1', name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-DR 101', aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' },
    { id: 30, schluessel: 'beim-kunden', name: 'Beim Kunden', art: 'zaehler', aktiv: 1 },
  ], {});
  const beleg = { ls_nummer: 'LS-1', belegart: 'LS', geraet_id: 1, tour_id: 5, fahrzeug: 'ro-dr101', kunde_nr: '10042', erstellt_am: '2026-12-11 09:00:00', storniert_am: null, korrigiert_am: null };
  const pos = [{ artikel_nr: 'F1', geliefert: '3', leergut: '2', geliefert_korr: null, leergut_korr: null }];
  r.setzeTypenMitBestand('F,S,Z');
  const s = sollAusBeleg(beleg, pos, artikel, kontext);
  assert.ok(s.zeilen.length > 0);
  assert.ok(s.zeilen.every((z) => z.zustand !== 'leer'), JSON.stringify(s.zeilen));
});
