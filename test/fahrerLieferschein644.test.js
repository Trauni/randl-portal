/**
 * #644/#611 Lieferschein in Lexware aus dem Fahrer-Beleg: Zeilenbau, Abgleich, Sperren, Ablauf mit Shop und Lexware –
 * alles ohne echte Aufrufe (Lexware-Client mit gemocktem fetch, Shop und Datenbank als Attrappen).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const L = require('../src/services/fahrerLieferschein');
const { createClient } = require('../src/services/lexware');
const { erstelleBelegeRouter } = require('../src/routes/api/fahrer/belege');

// Artikelstamm: Propan 11 kg mit Pfandflasche, Propan 11 kg mit Nutzung, Zubehör, Pfand- und Nutzungsflaschen-Artikel
const ARTIKEL = {
  T011: { artikel_nr: 'T011', bezeichnung: 'Propan 11 kg', typ: 'F', lexware_id: 'lx-t011', pfand_artikel_nr: 'P011', kaufflasche_artikel_nr: null },
  T011K: { artikel_nr: 'T011K', bezeichnung: 'Propan 11 kg Kauf', typ: 'F', lexware_id: 'lx-t011k', pfand_artikel_nr: null, kaufflasche_artikel_nr: 'K011' },
  Z100: { artikel_nr: 'Z100', bezeichnung: 'Druckminderer', typ: 'Z', lexware_id: 'lx-z100', pfand_artikel_nr: null, kaufflasche_artikel_nr: null },
  P011: { artikel_nr: 'P011', bezeichnung: 'Pfandflasche 11 kg', typ: 'P', lexware_id: 'lx-p011', pfand_artikel_nr: null, kaufflasche_artikel_nr: null },
  T005: { artikel_nr: 'T005', bezeichnung: 'Propan 5 kg', typ: 'F', lexware_id: 'lx-t005', pfand_artikel_nr: null, kaufflasche_artikel_nr: null },
  PAL: { artikel_nr: 'PAL', bezeichnung: 'Propan Palette', typ: 'F', lexware_id: 'lx-pal', pfand_artikel_nr: null, kaufflasche_artikel_nr: null },
  K011: { artikel_nr: 'K011', bezeichnung: 'Nutzung 11 kg', typ: 'S', lexware_id: 'lx-k011', pfand_artikel_nr: null, kaufflasche_artikel_nr: null },
};
const lex = (id, title, netPrice, extra = {}) => ({ id, title, type: 'PRODUCT', unitName: 'Stück', price: { netPrice, taxRate: 19 }, archived: false, ...extra });
const LEX = new Map([
  ['lx-t011', lex('lx-t011', 'Propan 11 kg Füllung', 24.5)],
  ['lx-t011k', lex('lx-t011k', 'Propan 11 kg Füllung (Kauf)', 24.5)],
  ['lx-t005', lex('lx-t005', 'Propan 5 kg Füllung', 14)],
  ['lx-pal', lex('lx-pal', 'Propan Palette', 300)],
  ['lx-z100', lex('lx-z100', 'Druckminderer 50 mbar', 19.9)],
  ['lx-p011', lex('lx-p011', 'Pfand Stahlflasche 11 kg', 40)],
  ['lx-k011', lex('lx-k011', 'Nutzung 11 kg', 49)],
]);
const pos = (artikel_nr, geliefert, leergut = 0, soll = geliefert) => ({ artikel_nr, bezeichnung: ARTIKEL[artikel_nr]?.bezeichnung || artikel_nr, soll, geliefert, leergut });
const zeilen = (positionen, artikel = ARTIKEL, lexArtikel = LEX) => L.baueZeilen({ positionen, artikel, lexArtikel });
const kurz = (r) => r.lineItems.map((z) => (z.type === 'text' ? `text:${z.name}` : `${z.id}×${z.quantity}`));

// ── Zeilenbau (Entscheidungen 5–7) ──

test('Tausch 1:1: nur die Füllung, kein Pfand; Preis = Listenpreis aus Lexware, Artikel über die Lexware-ID', () => {
  const r = zeilen([pos('T011', 3, 3)]);
  assert.deepEqual(r.sperren, []);
  assert.deepEqual(kurz(r), ['lx-t011×3']);
  assert.deepEqual(r.lineItems[0], {
    type: 'material', id: 'lx-t011', name: 'Propan 11 kg Füllung', quantity: 3, unitName: 'Stück',
    unitPrice: { currency: 'EUR', netAmount: 24.5, taxRatePercentage: 19 },
  });
});

test('Pfand nur bei Differenz: 3 voll, 1 leer → 2 × Pfandartikel', () => {
  assert.deepEqual(kurz(zeilen([pos('T011', 3, 1)])), ['lx-t011×3', 'lx-p011×2']);
});

test('Pfand über den ganzen Beleg: Differenzen mehrerer Positionen gleichen sich aus', () => {
  // 2 voll ohne Leergut, dazu eine reine Leergut-Abholung von 2 (0 voll) → Bilanz 0, kein Pfand
  assert.deepEqual(kurz(zeilen([pos('T011', 2, 0), pos('T011', 0, 2)])), ['lx-t011×2']);
});

test('Mehr Leergut als voll: Pfandartikel mit negativer Menge (zurückgenommene Ware)', () => {
  const r = zeilen([pos('T011', 1, 3)]);
  assert.deepEqual(r.sperren, []);
  assert.deepEqual(kurz(r), ['lx-t011×1', 'lx-p011×-2']);
  assert.ok(r.lineItems.every((z) => z.type !== 'text'));
});

test('Nur Leergut zurückgenommen: Beleg geht mit negativer Pfand-Zeile an Lexware', () => {
  const r = zeilen([pos('T011', 0, 2)]);
  assert.deepEqual(r.sperren, []);
  assert.deepEqual(kurz(r), ['lx-p011×-2']);
});

test('Nutzung: mehr voll als leer → Nutzungsflaschen-Artikel mit der Differenz', () => {
  assert.deepEqual(kurz(zeilen([pos('T011K', 2, 0)])), ['lx-t011k×2', 'lx-k011×2']);
  assert.deepEqual(kurz(zeilen([pos('T011K', 2, 2)])), ['lx-t011k×2'], 'Tausch 1:1: keine Nutzung');
});

test('Nutzung steht schon als eigene Position: zählt mit, nur der Rest kommt dazu', () => {
  assert.deepEqual(kurz(zeilen([pos('T011K', 3, 0), pos('K011', 1)])), ['lx-t011k×3', 'lx-k011×1', 'lx-k011×2']);
  assert.deepEqual(kurz(zeilen([pos('T011K', 2, 0), pos('K011', 2)])), ['lx-t011k×2', 'lx-k011×2']);
});

test('Füllung ohne zugewiesene Flasche: Differenz als Textzeile, Tausch 1:1 ohne Zeile', () => {
  assert.deepEqual(kurz(zeilen([pos('T005', 3, 1)])), ['lx-t005×3', 'text:Flaschen zu Propan 5 kg: 2 mehr voll geliefert als leer zurückgenommen']);
  assert.deepEqual(kurz(zeilen([pos('T005', 1, 2)])), ['lx-t005×1', 'text:Flaschen zu Propan 5 kg: 1 mehr leer zurückgenommen als voll geliefert']);
  assert.deepEqual(kurz(zeilen([pos('T005', 2, 2)])), ['lx-t005×2']);
  assert.deepEqual(kurz(zeilen([pos('PAL', 1, 0)])), ['lx-pal×1'], 'Palette zählt nicht als Flasche');
  assert.deepEqual(kurz(zeilen([pos('T005', 1, 0)], { ...ARTIKEL, T005: { ...ARTIKEL.T005, zaehlt_als_flasche: 0 } })), ['lx-t005×1']);
});

test('Nutzung: mehr leer als voll → nur eine Textzeile', () => {
  assert.deepEqual(kurz(zeilen([pos('T011K', 1, 2)])), ['lx-t011k×1', 'text:Nutzung: 1 × leere Flasche (Nutzung 11 kg) mehr zurückgenommen als voll geliefert']);
});

test('Pfandflasche als eigene Position geht in die Pfand-Bilanz, nicht doppelt', () => {
  // 2 Füllungen, 0 Leergut, zusätzlich 1 Pfandflasche zurückgenommen (Position P011 mit Leergut 1) → Pfand 1
  assert.deepEqual(kurz(zeilen([pos('T011', 2, 0), pos('P011', 0, 1)])), ['lx-t011×2', 'lx-p011×1']);
});

test('Zubehör: normale Zeile, kein Leergut, kein Pfand', () => {
  assert.deepEqual(kurz(zeilen([pos('Z100', 1)])), ['lx-z100×1']);
});

test('Fehlende Lexware-ID sperrt mit Hinweis auf den Artikel; beim Pfand nur, wenn eine Pfandzeile nötig ist', () => {
  const ohne = { ...ARTIKEL, T011: { ...ARTIKEL.T011, lexware_id: null } };
  assert.match(zeilen([pos('T011', 1, 1)], ohne).sperren.join(), /T011 \(Propan 11 kg\): keine Lexware-ID/);

  const ohnePfand = { ...ARTIKEL, P011: { ...ARTIKEL.P011, lexware_id: null } };
  assert.deepEqual(zeilen([pos('T011', 2, 2)], ohnePfand).sperren, [], 'Tausch 1:1 braucht keinen Pfandartikel');
  assert.match(zeilen([pos('T011', 2, 0)], ohnePfand).sperren.join(), /Pfandartikel P011/);
});

test('Artikel in Lexware archiviert, nicht gefunden oder nicht im Stamm: gesperrt', () => {
  const archiviert = new Map(LEX); archiviert.set('lx-t011', { ...LEX.get('lx-t011'), archived: true });
  assert.match(zeilen([pos('T011', 1, 1)], ARTIKEL, archiviert).sperren.join(), /archiviert/);
  const fehlt = new Map(LEX); fehlt.delete('lx-z100');
  assert.match(zeilen([pos('Z100', 1)], ARTIKEL, fehlt).sperren.join(), /Z100.*in Lexware nicht gefunden/);
  assert.match(zeilen([pos('X999', 1)]).sperren.join(), /X999.*nicht im Artikelstamm/);
});

test('Nichts geliefert und kein Leergut: gesperrt', () => {
  assert.deepEqual(zeilen([pos('T011', 0, 0)]).sperren, ['Der Beleg hat keine gelieferte Position']);
});

// ── Abgleich (Entscheidung 2) ──

test('Abgleich: weniger geliefert, anderes Leergut und nicht bestellte Ware sind markiert', () => {
  const a = L.abgleich({
    positionen: [pos('T011', 2, 1, 3), pos('Z100', 1, 0, 0)],
    bestellt: [{ artikel_nr: 'T011', soll_menge: 3, soll_leergut: null }],
    artikel: ARTIKEL,
  });
  const t = a.find((z) => z.artikelNr === 'T011');
  assert.deepEqual(
    { bestellt: t.bestellt, geliefert: t.geliefert, leergut: t.leergut, erwartet: t.leergutErwartet, m: t.abweichungMenge, l: t.abweichungLeergut },
    { bestellt: 3, geliefert: 2, leergut: 1, erwartet: 3, m: true, l: true });
  const z = a.find((x) => x.artikelNr === 'Z100');
  assert.equal(z.nichtBestellt, true);
  assert.equal(z.leergutErwartet, 0, 'Zubehör: kein Leergut erwartet');
});

test('Abgleich: bestelltes Leergut zählt statt Tausch 1:1; ohne Bestellung keine Abweichungen', () => {
  const a = L.abgleich({ positionen: [pos('T011', 2, 0)], bestellt: [{ artikel_nr: 'T011', soll_menge: 2, soll_leergut: 0 }], artikel: ARTIKEL });
  assert.equal(a[0].abweichungLeergut, false);
  const ohne = L.abgleich({ positionen: [pos('T011', 2, 0)], artikel: ARTIKEL });
  assert.equal(ohne[0].bestellt, null);
  assert.equal(ohne[0].abweichungMenge, false);
});

// ── Sperren, Texte, Datum ──

const BELEG = {
  ls_nummer: 'LS-T1-0031', belegart: 'LS', tour_id: 7, tour_name: 'Obing Do', tour_status: 'beendet', buero_check_am: new Date('2026-12-17T16:00:00Z'),
  stopp_id: 70, bestell_id: 'a1b2c3d4-0000-0000-0000-000000000000', kunde_nr: '10042', manuell: 0, fahrer_name: 'Sepp Huber',
  erstellt_am: new Date('2026-12-17T09:15:00Z'), unterzeichner: 'Maier', art: null, abstellort: null,
  storniert_am: null, lexware_id: null, lexware_sperre: null, positionen: [pos('T011', 3, 1)],
};

test('Sperren: erst nach Büro-Check, Barverkauf und Storno ohne Knopf, stornierte Tour geht', () => {
  assert.deepEqual(L.belegSperren(BELEG), []);
  assert.match(L.belegSperren({ ...BELEG, buero_check_am: null }).join(), /noch nicht abgeschlossen/);
  assert.equal(L.belegSperren({ ...BELEG, belegart: 'BV' }), null);
  assert.equal(L.belegSperren({ ...BELEG, storniert_am: new Date() }), null);
  assert.deepEqual(L.belegSperren({ ...BELEG, tour_status: 'storniert', buero_check_am: null }), []);
  assert.match(L.belegSperren({ ...BELEG, tour_id: null }).join(), /keiner Tour/);
  const jetzt = Date.parse('2026-12-17T17:00:00Z');
  assert.match(L.belegSperren({ ...BELEG, lexware_sperre: new Date(jetzt - 30000) }, jetzt).join(), /läuft gerade/);
  assert.deepEqual(L.belegSperren({ ...BELEG, lexware_sperre: new Date(jetzt - 10 * 60000) }, jetzt), [], 'alte Sperre verfällt');
});

test('Texte: Belegnummer, Lieferdatum, Tour, Fahrer, Shop-Bestellung; abgestellt mit Ort', () => {
  const t = L.texte({ beleg: BELEG, bestellung: { id: BELEG.bestell_id, kunden_bestellnr: 'PO-778' } });
  assert.equal(t.einleitung, 'Fahrer-Beleg LS-T1-0031, geliefert am 17.12.2026\nTour: Obing Do, Fahrer: Sepp Huber\nShop-Bestellung #A1B2C3D4, Ihre Bestellnummer: PO-778');
  assert.equal(t.bemerkung, 'Empfang bestätigt von Maier.');
  const ab = L.texte({ beleg: { ...BELEG, art: 'abgestellt', abstellort: 'hinter der Garage' }, bestellung: null });
  assert.equal(ab.bemerkung, 'Abgestellt, Kunde nicht angetroffen. Ort: hinter der Garage.');
  assert.match(L.texte({ beleg: { ...BELEG, manuell: 1, bestell_id: null }, bestellung: null }).einleitung, /Ohne Bestellung/);
});

test('Lexware-Datum: Tag in Berlin mit Winter- und Sommerzeit', () => {
  assert.equal(L.lexwareDatum(new Date('2026-12-17T23:30:00Z')), '2026-12-18T00:00:00.000+01:00');
  assert.equal(L.lexwareDatum(new Date('2026-07-01T10:00:00Z')), '2026-07-01T00:00:00.000+02:00');
});

// ── Ablauf mit Attrappen ──

function aufbau({ beleg = BELEG, bestellung = { id: BELEG.bestell_id, customer_id: 55, done: false, status: 'new', lexware_voucher_id: null, kunden_bestellnr: null },
  kunde = { id: 55, name: 'Gasthof Maier', lexware_id: 'lx-kontakt-55', lexware_customer_number: '10042' }, barzahler = false, lexFehler = null, sperreFrei = true, shopFertigFehler = null } = {}) {
  const log = { lexware: [], done: 0, gespeichert: null, fehler: null, bestellung: null, sperreGeloest: false };
  let b = { ...beleg };
  let order = bestellung ? { ...bestellung } : null;
  const store = {
    async belegFuerLexware() { return { ...b }; },
    async belegeNebenPc() { return nebenPc; },
    async bestelltePositionen() { return [{ artikel_nr: 'T011', soll_menge: 3, soll_leergut: null }]; },
    async artikelZu() { return ARTIKEL; },
    async sperreSetzen() { return sperreFrei; },
    async sperreLoesen() { log.sperreGeloest = true; },
    async uebergabeSpeichern(n, v) { log.gespeichert = v; b = { ...b, lexware_id: v.id }; },
    async fehlerSpeichern(n, text) { log.fehler = text; },
    async bestellungSpeichern(n, v) { log.bestellung = v; },
  };
  const lexware = {
    async createVoucher(typ, payload, opt = {}) {
      log.lexware.push({ typ, payload, opt });
      if (typeof lexFehler === 'function') { const e = lexFehler(log.lexware.length, opt); if (e) throw e; } else if (lexFehler) throw lexFehler;
      return { id: 'lx-ls-1' };
    },
  };
  const shop = {
    async bestellung() { return order ? { ...order } : null; },
    async kunde() { return kunde; },
    async sucheKunden() { return kunde ? [kunde] : []; },
    async bestellungFertig() { if (shopFertigFehler) throw shopFertigFehler; log.done++; order.done = !order.done; return { done: order.done }; },
  };
  const dienst = L.erstelleLieferscheinDienst({ store, lexware, ladeLexArtikel: async () => [...LEX.values()], shop, istBarzahler: async () => { if (barzahler instanceof Error) throw barzahler; return barzahler; }, uhr: () => Date.parse('2026-12-17T17:00:00Z') });
  return { dienst, log };
}

let nebenPc = [];
test('#724: zweiter Beleg zur selben Bestellung → Hinweis, aber keine Sperre', async () => {
  nebenPc = [{ ls_nummer: 'LS-BUERO-0001', lexware_id: 'x' }];
  try {
    const v = await aufbau().dienst.vorbereiten('LS-T1-0031');
    assert.match(v.hinweise[0], /LS-BUERO-0001 \(schon in Lexware\)/);
    assert.deepEqual(v.sperren, []);
  } finally { nebenPc = []; }
});

test('Übergabe: Entwurf in Lexware (deliverynote, ohne finalize), Kontakt, Datum, Zeilen; danach Bestellung fertig', async () => {
  const { dienst, log } = aufbau();
  const v = await dienst.vorbereiten('LS-T1-0031');
  assert.deepEqual(v.sperren, []);
  assert.equal(v.abgleich[0].abweichungLeergut, true);

  const r = await dienst.uebergeben('LS-T1-0031', 'Klaus Parzinger');
  assert.deepEqual(r, { lexwareId: 'lx-ls-1', bestellung: 'fertig' });
  assert.equal(log.lexware.length, 1);
  const { typ, payload, opt } = log.lexware[0];
  assert.equal(typ, 'deliverynote');
  assert.equal(opt.vorgaenger, null);
  assert.deepEqual(payload.address, { contactId: 'lx-kontakt-55' });
  assert.equal(payload.voucherDate, '2026-12-17T00:00:00.000+01:00');
  assert.deepEqual(payload.shippingConditions, { shippingType: 'delivery', shippingDate: '2026-12-17T00:00:00.000+01:00' });
  assert.deepEqual(payload.lineItems.map((z) => `${z.id}×${z.quantity}`), ['lx-t011×3', 'lx-p011×2']);
  assert.equal(log.gespeichert.von, 'Klaus Parzinger');
  assert.equal(log.done, 1);
  assert.ok(log.bestellung.am instanceof Date);
});

test('Bestellung schon fertig: /done wird nicht aufgerufen (es schaltet um)', async () => {
  const { dienst, log } = aufbau({ bestellung: { id: BELEG.bestell_id, customer_id: 55, done: true, status: 'new' } });
  const r = await dienst.uebergeben('LS-T1-0031', 'Klaus');
  assert.equal(r.bestellung, 'war_fertig');
  assert.equal(log.done, 0);
});

test('Beleg ohne Bestellung: Kunde über die Kundennummer, Lieferschein ja, keine Bestellung auf fertig', async () => {
  const { dienst, log } = aufbau({ beleg: { ...BELEG, manuell: 1, bestell_id: null, stopp_id: null }, bestellung: null });
  const r = await dienst.uebergeben('LS-T1-0031', 'Klaus');
  assert.deepEqual(r, { lexwareId: 'lx-ls-1', bestellung: 'keine' });
  assert.equal(log.lexware[0].payload.address.contactId, 'lx-kontakt-55');
  assert.equal(log.done, 0);
});

test('Kunde ohne Lexware-Kontakt: gesperrt mit Hinweis, Lexware wird nicht gerufen', async () => {
  const { dienst, log } = aufbau({ kunde: { id: 55, name: 'Neu', lexware_id: null, lexware_customer_number: '10042' } });
  const v = await dienst.vorbereiten('LS-T1-0031');
  assert.deepEqual(v.sperren, ['Kunde erst in Lexware anlegen bzw. verknüpfen']);
  await assert.rejects(dienst.uebergeben('LS-T1-0031', 'Klaus'), (e) => e.status === 409 && e.code === 'gesperrt' && /Lexware anlegen/.test(e.message));
  assert.equal(log.lexware.length, 0);
});

test('Tour nicht abgeschlossen oder schon übergeben: kein Anlegen', async () => {
  const offen = aufbau({ beleg: { ...BELEG, buero_check_am: null } });
  await assert.rejects(offen.dienst.uebergeben('LS-T1-0031', 'K'), (e) => e.code === 'gesperrt' && /Büro-Check/.test(e.message));
  const schon = aufbau({ beleg: { ...BELEG, lexware_id: 'lx-alt' } });
  const v = await schon.dienst.vorbereiten('LS-T1-0031');
  assert.equal(v.status.lexwareId, 'lx-alt');
  await assert.rejects(schon.dienst.uebergeben('LS-T1-0031', 'K'), (e) => e.code === 'schon_uebergeben');
  assert.equal(offen.log.lexware.length + schon.log.lexware.length, 0);
});

test('Barverkauf und stornierter Beleg: kein Lieferschein vorgesehen', async () => {
  const bv = aufbau({ beleg: { ...BELEG, belegart: 'BV' } });
  assert.equal((await bv.dienst.vorbereiten('BV-L1-1')).moeglich, false);
  await assert.rejects(bv.dienst.uebergeben('BV-L1-1', 'K'), (e) => e.code === 'nicht_vorgesehen');
});

test('Läuft schon (Doppelklick): zweite Übergabe abgelehnt, Lexware nur einmal', async () => {
  const { dienst, log } = aufbau({ sperreFrei: false });
  await assert.rejects(dienst.uebergeben('LS-T1-0031', 'K'), (e) => e.code === 'laeuft');
  assert.equal(log.lexware.length, 0);
});

test('Lexware-Fehler: am Beleg gespeichert, Sperre gelöst, Bestellung bleibt offen', async () => {
  const err = Object.assign(new Error('Lexware POST /delivery-notes (400): contactId unbekannt'), { status: 400 });
  const { dienst, log } = aufbau({ lexFehler: err });
  await assert.rejects(dienst.uebergeben('LS-T1-0031', 'K'), (e) => e.code === 'lexware_fehler' && e.status === 502);
  assert.match(log.fehler, /contactId unbekannt/);
  assert.equal(log.sperreGeloest, true);
  assert.equal(log.done, 0);
});

test('Auftragsbestätigung aus dem Shop: Lieferschein wird verknüpft; lehnt Lexware das ab (406), ohne Verknüpfung', async () => {
  const mitAb = { id: BELEG.bestell_id, customer_id: 55, done: false, status: 'in_lexware', lexware_voucher_id: 'lx-ab-9' };
  const ok = aufbau({ bestellung: mitAb });
  await ok.dienst.uebergeben('LS-T1-0031', 'K');
  assert.equal(ok.log.lexware[0].opt.vorgaenger, 'lx-ab-9');

  const nein = aufbau({ bestellung: mitAb, lexFehler: (n, opt) => (opt.vorgaenger ? Object.assign(new Error('406'), { status: 406 }) : null) });
  const r = await nein.dienst.uebergeben('LS-T1-0031', 'K');
  assert.equal(r.lexwareId, 'lx-ls-1');
  assert.equal(nein.log.lexware.length, 2);
  assert.equal(nein.log.lexware[1].opt.vorgaenger, undefined);
});

test('Bestellung im Shop storniert: Lieferschein bleibt, Bestellung nicht angefasst, Hinweis am Beleg', async () => {
  const st = aufbau({ bestellung: { id: BELEG.bestell_id, customer_id: 55, done: false, status: 'cancelled' } });
  const r = await st.dienst.uebergeben('LS-T1-0031', 'K');
  assert.equal(r.lexwareId, 'lx-ls-1');
  assert.equal(r.bestellung, 'fehler');
  assert.match(st.log.bestellung.fehler, /storniert/);
  assert.equal(st.log.done, 0);
});

test('Shop nicht erreichbar beim Fertigsetzen: Lieferschein bleibt angelegt, Fehler am Beleg', async () => {
  const { dienst, log } = aufbau({ shopFertigFehler: new Error('Shop-API 502') });
  const r = await dienst.uebergeben('LS-T1-0031', 'K');
  assert.equal(r.lexwareId, 'lx-ls-1');
  assert.equal(r.bestellung, 'fehler');
  assert.match(r.hinweis, /nicht auf fertig gesetzt: Shop-API 502/);
  assert.match(log.bestellung.fehler, /Shop-API 502/);
  assert.equal(log.gespeichert.id, 'lx-ls-1');
});

// ── Lexware-Client mit gemocktem fetch ──

test('Lexware-Client: Lieferschein geht an POST /v1/delivery-notes ohne finalize, mit AB als precedingSalesVoucherId', async () => {
  const aufrufe = [];
  const c = createClient({
    apiKey: 'test', abstandMs: 0, warte: async () => {},
    fetchImpl: async (url, o) => { aufrufe.push({ url, o }); return { ok: true, status: 201, text: async () => '{"id":"lx-neu"}', headers: { get: () => null } }; },
  });
  assert.deepEqual(await c.createVoucher('deliverynote', { a: 1 }), { id: 'lx-neu' });
  await c.createVoucher('deliverynote', { a: 1 }, { vorgaenger: 'lx-ab' });
  assert.equal(aufrufe[0].url, 'https://api.lexware.io/v1/delivery-notes');
  assert.equal(aufrufe[0].o.method, 'POST');
  assert.ok(!aufrufe[0].url.includes('finalize'));
  assert.equal(aufrufe[1].url, 'https://api.lexware.io/v1/delivery-notes?precedingSalesVoucherId=lx-ab');
});

// ── Route ──

test('Route: GET zeigt Abgleich und kannErstellen, POST legt an und meldet Sperren als 409', async () => {
  const { dienst } = aufbau();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: { username: 'klaus', fullName: 'Klaus Parzinger' } }; next(); });
  app.use('/b', erstelleBelegeRouter({ store: {}, lieferschein: dienst }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const basis = `http://127.0.0.1:${server.address().port}/b/LS-T1-0031/lexware`;
  try {
    const g = await (await fetch(basis)).json();
    assert.equal(g.kannErstellen, true);
    assert.equal(g.abgleich.length, 1);
    assert.deepEqual(g.zeilen.map((z) => z.name), ['Propan 11 kg Füllung', 'Pfand Stahlflasche 11 kg']);
    const p = await fetch(basis, { method: 'POST' });
    assert.equal(p.status, 201);
    assert.equal((await p.json()).lexwareId, 'lx-ls-1');
    const nochmal = await fetch(basis, { method: 'POST' });
    assert.equal(nochmal.status, 409);
    assert.equal((await nochmal.json()).code, 'schon_uebergeben');
  } finally { server.close(); }
});

// ── #735: Barzahler nur nach Rückfrage ──
test('#735: Barzahler oder unklar → ohne passende Bestätigung geht nichts an Lexware', async () => {
  const faelle = [
    [true, null, /ist Barzahler/], [true, 'unbekannt', /ist Barzahler/], [true, true, /ist Barzahler/],
    [null, null, /nicht feststellbar/], [new Error('DB weg'), null, /nicht feststellbar/],
  ];
  for (const [barzahler, bestaetigt, text] of faelle) {
    const { dienst, log } = aufbau({ barzahler });
    await assert.rejects(dienst.uebergeben('LS-T1-0031', 'Klaus', { bestaetigt }), (e) => e.status === 409 && e.code === 'barzahler_bestaetigen' && text.test(e.message));
    assert.equal(log.lexware.length, 0); assert.equal(log.done, 0); assert.equal(log.gespeichert, null);
  }
});

test('#735: bestätigt → Übergabe läuft, die Bestätigung steht am Beleg; Rechnungskunde ohne Rückfrage', async () => {
  for (const [barzahler, bestaetigt, gemerkt] of [[true, 'ja', 'ja'], [null, 'unbekannt', 'unbekannt'], [null, 'ja', 'unbekannt'], [false, null, null]]) {
    const { dienst, log } = aufbau({ barzahler });
    assert.equal((await dienst.vorbereiten('LS-T1-0031')).barzahler, barzahler);
    await dienst.uebergeben('LS-T1-0031', 'Klaus', { bestaetigt });
    assert.equal(log.lexware.length, 1);
    assert.equal(log.gespeichert.barzahler, gemerkt); assert.equal(log.gespeichert.von, 'Klaus');
  }
});

test('#735 Route: GET sagt Barzahler, POST ohne Bestätigung 409, mit Bestätigung 201', async () => {
  const { dienst, log } = aufbau({ barzahler: true });
  const app = express();
  app.use(express.json());
  app.use('/b', erstelleBelegeRouter({ store: {}, lieferschein: dienst }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const basis = `http://127.0.0.1:${server.address().port}/b/LS-T1-0031/lexware`;
  const post = (body) => fetch(basis, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const g = await (await fetch(basis)).json();
    assert.deepEqual([g.barzahler, g.kannErstellen], [true, true]);
    const nein = await post({});
    assert.equal(nein.status, 409); assert.equal((await nein.json()).code, 'barzahler_bestaetigen'); assert.equal(log.lexware.length, 0);
    assert.equal((await post({ barzahlerBestaetigt: 'ja' })).status, 201);
  } finally { server.close(); }
});
