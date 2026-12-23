/** Bestellung nach dem Einplanen geändert oder storniert: Der Stopp in der Tour zieht mit. Fachregeln und Dienst mit RAM-Speicher. */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const plan = require('../src/services/fahrerPlanung');
const { FahrerFehler } = require('../src/services/fahrerKrypto');
const { erstelleBestellAbgleich } = require('../src/services/fahrerBestellAbgleich');

const ID = '11111111-aaaa-bbbb-cccc-000000000001';
const bestellung = (extra = {}) => ({
  id: ID, status: 'new', lexware_customer_number: '10001', customer_name: 'Gasthof Rosenheim', customer_id: 'k1', delivery_address_id: 5,
  delivery_strasse: 'Hauptstr. 1', delivery_plz: '83022', delivery_ort: 'Rosenheim', delivery_note: 'Hintereingang',
  items: [{ product_id: 'RG-7801200', articleNumber: 'RG-7801200', productName: 'Propan 11 kg', quantity: 4, emptyReturn: 4 }], ...extra,
});
const mitMenge = (quantity, emptyReturn = quantity) => ({ items: [{ product_id: 'RG-7801200', productName: 'Propan 11 kg', quantity, emptyReturn }] });

let shop; let stopp; let protokoll; let kunde; let fehlschlag;
const store = {
  async pcBelegZuBestellung() { return pcBeleg; },
  async stoppZuBestellung(id) { return stopp && stopp.sperre === id ? { ...stopp } : null; },
  async stopps() { return stopp ? [{ ...stopp }] : []; },
  async unbekannteArtikel(nr) { return nr.filter((n) => n === 'XXX'); },
  async uebernimmBestellung(tourId, stoppId, w, p) {
    if (fehlschlag) fehlschlag();
    Object.assign(stopp, { positionen: w.positionen, lieferzeit: w.lieferzeit, hinweise: w.hinweise, kunde_adresse: w.kundeAdresse });
    protokoll.push(p);
  },
  async storniereStopp(tourId, stoppId, p) { if (stopp.tour_status === 'entwurf') stopp = null; else Object.assign(stopp, { status: 'storniert', sperre: null }); protokoll.push(p); },
};
const dienst = erstelleBestellAbgleich({
  store, holeBestellung: async () => shop, uhr: () => Date.parse('2026-12-23T08:00:00Z'),
  holeKunde: async () => { if (!kunde) throw new Error('Shop-API 502'); return kunde; },
});
/** Speichern wie in der Route: alten Stand merken, Shop ändern, abgleichen. */
async function speichere(aenderung) {
  const alt = await dienst.vorher(ID);
  shop = { ...shop, ...aenderung };
  return dienst.nachAenderung(ID, alt, { von: 'Büro' });
}

let pcBeleg = null;
beforeEach(() => {
  pcBeleg = null;
  shop = bestellung(); protokoll = []; fehlschlag = null; kunde = { billing_street: 'Salmering 1a', billing_zip: '83134', billing_city: 'Prutting' };
  const s = plan.stoppAusBestellung(shop);
  stopp = { id: 7, tour_id: 3, bestell_id: ID, sperre: ID, status: 'offen', kunde_name: s.kundeName, kunde_adresse: s.kundeAdresse, hinweise: s.hinweise, lieferzeit: s.lieferzeit,
    positionen: s.positionen, tour_status: 'entwurf', bezeichnung: 'Montag', datum: '2026-12-28' };
});

test('Stückzahl und Lieferhinweis geändert: Stopp im Entwurf zieht mit, Eintrag im Protokoll', async () => {
  const r = await speichere({ ...mitMenge(6), delivery_note: 'Bitte klingeln' });
  assert.equal(r.status, 'uebernommen');
  assert.equal(r.achtung, false);
  assert.deepEqual(r.aenderungen, ['Propan 11 kg: 4 → 6, Leergut 4 → 6', 'Hinweis: Bitte klingeln']);
  assert.deepEqual(stopp.positionen, [{ artikelNr: '7801200', soll: 6, leergut: 6 }]);
  assert.equal(stopp.hinweise, 'Bitte klingeln');
  assert.equal(protokoll[0].von, 'Büro');
  assert.match(protokoll[0].grund, /^Gasthof Rosenheim: Propan 11 kg: 4 → 6/);
});

test('Artikel dazu und weg, Hinweis gelöscht', async () => {
  const r = await speichere({ delivery_note: '', items: [{ product_id: '7801300', productName: 'Propan 33 kg', quantity: 2, emptyReturn: 1 }] });
  assert.deepEqual(r.aenderungen, ['entfällt: Propan 11 kg', 'neu: 2 Propan 33 kg, Leergut 1', 'Hinweis entfernt']);
  assert.equal(stopp.hinweise, null);
});

test('Von Hand im Stopp Nachgetragenes bleibt, wenn sich in der Bestellung nur die Menge ändert (#579)', async () => {
  Object.assign(stopp, { kunde_adresse: 'Hinterhof 3, 83022 Rosenheim', hinweise: 'Schlüssel beim Nachbarn', lieferzeit: 'vormittags' });
  await speichere(mitMenge(5));
  assert.equal(stopp.positionen[0].soll, 5);
  assert.deepEqual([stopp.kunde_adresse, stopp.hinweise, stopp.lieferzeit], ['Hinterhof 3, 83022 Rosenheim', 'Schlüssel beim Nachbarn', 'vormittags']);
});

test('Lieferadresse: andere Adresse der Bestellung, zurück auf die Hauptadresse des Kunden, Kunde nicht abrufbar', async () => {
  let r = await speichere({ delivery_address_id: 6, delivery_strasse: 'Lagerweg 2' });
  assert.equal(stopp.kunde_adresse, 'Lagerweg 2, 83022 Rosenheim');
  r = await speichere({ delivery_address_id: null, delivery_strasse: null, delivery_plz: null, delivery_ort: null });
  assert.equal(stopp.kunde_adresse, 'Salmering 1a, 83134 Prutting');
  await speichere({ delivery_address_id: 5, delivery_strasse: 'Hauptstr. 1', delivery_plz: '83022', delivery_ort: 'Rosenheim' });
  kunde = null;
  r = await speichere({ delivery_address_id: null, delivery_strasse: null, delivery_plz: null, delivery_ort: null, ...mitMenge(9) });
  assert.equal(stopp.positionen[0].soll, 9);
  assert.equal(stopp.kunde_adresse, 'Hauptstr. 1, 83022 Rosenheim', 'alte Adresse bleibt stehen');
  assert.equal(r.achtung, true);
  assert.match(r.text, /Adresse im Stopp bitte prüfen/);
});

test('Freigegebene Tour: Stopp zieht mit, das Büro erfährt vom Neuladen am Tablet', async () => {
  stopp.tour_status = 'freigegeben';
  const r = await speichere(mitMenge(6));
  assert.equal(stopp.positionen[0].soll, 6);
  assert.equal(r.achtung, true);
  assert.match(r.text, /Touren neu laden/);
});

test('Tour unterwegs oder ausgeliefert: Stopp bleibt, wie er geladen wurde, das Büro bekommt einen Hinweis', async () => {
  stopp.tour_status = 'unterwegs';
  let r = await speichere(mitMenge(6));
  assert.equal(r.status, 'nicht_uebernommen');
  assert.match(r.text, /unterwegs.*anrufen/);
  Object.assign(stopp, { tour_status: 'beendet', status: 'beliefert' });
  r = await speichere(mitMenge(7));
  assert.match(r.text, /schon ausgeliefert/);
  assert.equal(stopp.positionen[0].soll, 4);
  assert.equal(protokoll.length, 0);
});

test('Am Stopp wurde nur getauscht (#734): der Hinweis behauptet keine Lieferung', async () => {
  Object.assign(stopp, { tour_status: 'unterwegs', status: 'beliefert', nurTausch: true });
  let r = await speichere(mitMenge(6));
  assert.match(r.text, /nur defekte Flaschen getauscht.*nicht ausgeliefert.*anrufen/);
  stopp.tour_status = 'beendet';
  r = await speichere(mitMenge(7));
  assert.doesNotMatch(r.text, /anrufen|Lieferschein/);
});

test('Tour fährt genau während des Speicherns los: Hinweis statt Fehler', async () => {
  fehlschlag = () => { stopp.tour_status = 'unterwegs'; throw new FahrerFehler(409, 'tour_gesperrt', 'Tour ist „unterwegs“'); };
  const r = await speichere(mitMenge(6));
  assert.match(r.text, /unterwegs.*anrufen/);
});

test('Nichts zu tun: keine Tour, nichts Wichtiges geändert', async () => {
  assert.equal(await speichere({ kunden_bestellnr: 'B-77' }), null);
  stopp.sperre = null;
  assert.equal(await speichere(mitMenge(6)), null);
  assert.equal(await dienst.nachStorno(ID), null);
});

test('#724: Bestellung mit Beleg vom PC: Änderung und Storno sagen, dass der Beleg bleibt', async () => {
  stopp.sperre = null; pcBeleg = 'LS-BUERO-0001';
  assert.match((await speichere(mitMenge(6))).text, /LS-BUERO-0001.*bleibt unverändert/);
  assert.equal((await dienst.nachStorno(ID)).achtung, true);
});

test('Artikel nicht im Stamm oder keine Mengen mehr: Tour bleibt, Grund kommt zurück', async () => {
  let r = await speichere({ items: [{ product_id: 'XXX', quantity: 1 }] });
  assert.match(r.text, /nicht im Stamm: XXX/);
  r = await speichere(mitMenge(0));
  assert.match(r.text, /keine Mengen/);
  assert.equal(stopp.positionen[0].soll, 4);
});

test('Storno der Bestellung: Entwurf entfernt den Stopp, freigegeben markiert ihn, unterwegs nur Hinweis', async () => {
  stopp.tour_status = 'unterwegs';
  assert.match((await dienst.nachStorno(ID)).text, /unterwegs.*anrufen/);
  stopp.tour_status = 'freigegeben';
  const r = await dienst.nachStorno(ID, { von: 'Büro' });
  assert.equal(r.achtung, true);
  assert.equal(stopp.status, 'storniert');
  Object.assign(stopp, { status: 'offen', sperre: ID, tour_status: 'entwurf' });
  assert.equal((await dienst.nachStorno(ID)).achtung, false);
  assert.equal(stopp, null);
});

test('Abweichung bei schon geplanten Touren: Mengen und Hinweis der Bestellung, Vorlagenwerte und Handadresse zählen nicht', () => {
  assert.equal(plan.stoppAbweichung(stopp, shop), null);
  assert.deepEqual(plan.stoppAbweichung(stopp, { ...shop, ...mitMenge(6), delivery_note: 'neu' }).aenderungen, ['Propan 11 kg: 4 → 6, Leergut 4 → 6', 'Hinweis: neu']);
  assert.equal(plan.stoppAbweichung({ ...stopp, lieferzeit: 'bis 11 Uhr', hinweise: 'aus Vorlage' }, { ...shop, delivery_note: null }), null);
  assert.equal(plan.stoppAbweichung({ ...stopp, kunde_adresse: 'von Hand 1, 83022 Rosenheim' }, { ...shop, delivery_strasse: null }), null);
  assert.equal(plan.stoppAbweichung(stopp, { ...shop, status: 'cancelled' }).storniert, true);
  assert.equal(plan.stoppAbweichung(stopp, { ...shop, items: [] }), null);
});

test('Übernehmen aus der Disposition: bringt den Stopp auf den Stand der Bestellung, stornierte raus', async () => {
  shop = { ...shop, ...mitMenge(8) };
  assert.equal((await dienst.uebernehmen(3, 7, { von: 'Büro' })).status, 'uebernommen');
  assert.equal(stopp.positionen[0].soll, 8);
  assert.equal((await dienst.uebernehmen(3, 7)).status, 'unveraendert');
  await assert.rejects(dienst.uebernehmen(3, 99), (e) => e.code === 'stopp_nicht_gefunden');
  shop = { ...shop, status: 'cancelled' };
  assert.equal((await dienst.uebernehmen(3, 7)).status, 'storniert');
  assert.equal(stopp, null);
});
