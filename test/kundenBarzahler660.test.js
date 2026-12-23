/** #660: Schalter „Barzahler“ im Kundenmodul. Ohne echte Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { barzahlerSchluessel, erstelleKundenstamm, istBarzahler, kundeFuerApp } = require('../src/services/fahrerKundenstamm');
const bar = require('../src/services/kundenBarzahler');

test('Schlüssel: SER-Nummer und Shop-ID; Kunde ohne SER-Nummer über die ID', () => {
  const s = new Set([{ ser_nr: '126046', kunde_id: null }, { ser_nr: null, kunde_id: '8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b' }].flatMap(barzahlerSchluessel));
  assert.deepEqual([...s], ['126046', 'id:8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b']);
  assert.equal(istBarzahler({ id: 1, customer_number: '126046' }, s), true);
  assert.equal(istBarzahler({ id: '8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b', customer_number: null, lexware_customer_number: '10999' }, s), true);
  assert.equal(istBarzahler({ id: 2, customer_number: '' }, s), false);
  assert.equal(kundeFuerApp({ id: '8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b', lexware_customer_number: '10999', name: 'Neu' }, s).barzahler, true);
});

function fakeDb() {
  const log = [];
  const conn = {
    beginTransaction: async () => log.push('BEGIN'), commit: async () => log.push('COMMIT'), rollback: async () => log.push('ROLLBACK'), release: () => {},
    execute: async (sql, p) => { log.push([sql.split(' ')[0], p]); return [{}]; },
  };
  return { log, db: { getConnection: async () => conn, execute: async () => [[{ ser_nr: '5', kunde_id: null }]] } };
}

test('setze: an löscht alte Einträge (ID oder SER) und legt einen neuen an; aus löscht nur', async () => {
  const { log, db } = fakeDb();
  assert.deepEqual(await bar.setze({ id: '8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b', customer_number: '126046', company_name: 'Bräuherr' }, true, 'Klaus', db), { barzahler: true });
  assert.deepEqual(log.filter(Array.isArray).map((l) => l[0]), ['DELETE', 'INSERT']);
  assert.deepEqual(log.find((l) => l[0] === 'INSERT')[1], ['126046', '8f1c2a4e-0b7d-4c1e-9a3f-5d6e7f809a1b', 'Bräuherr', 'Klaus']);
  const b = fakeDb();
  await bar.setze({ id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', customer_number: null, name: 'Ohne SER' }, false, 'Klaus', b.db);
  assert.deepEqual(b.log.filter(Array.isArray).map((l) => [l[0], l[1]]), [['DELETE', ['1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', null, null]]]);
  await assert.rejects(bar.setze({ id: 'x' }, true, 'k', db), (e) => e.status === 400);
  await assert.rejects(bar.setze({ id: 812 }, true, 'k', db), (e) => e.status === 400);
});

test('markiere: Feld barzahler an jedem Kunden', async () => {
  const { db } = fakeDb();
  const r = await bar.markiere([{ id: 1, customer_number: '5' }, { id: 2, customer_number: '6' }], db);
  assert.deepEqual(r.map((k) => k.barzahler), [true, false]);
});

// ── #735: Kennzeichen fürs Büro ──
/** Kundenstamm über einem gestellten Shop. zustand.warte: Versprechen, auf das der Shop vor der Antwort wartet. */
function stamm(kunden, markiert, zustand = {}) {
  zustand.jetzt = 0; zustand.abrufe = 0;
  return erstelleKundenstamm({
    shopFetch: async () => { zustand.abrufe++; await zustand.warte; if (zustand.weg) throw new Error('502'); return { ok: true, json: async () => ({ total: kunden.length, customers: kunden }) }; },
    barzahler: async () => [...markiert], ausgeblendet: async () => new Set(zustand.raus || []), uhr: () => zustand.jetzt,
  });
}
const kd = (id, ser, lex, name = `K${id}`) => ({ id, customer_number: ser, lexware_customer_number: lex, name });

test('#735: zwei Shop-Kunden mit derselben Lexware-Nummer → Kennzeichen zählt, egal an welchem', async () => {
  for (const ser of ['5', '6']) {
    const hole = stamm([kd(1, '5', '10892'), kd(2, '6', '10892')], [ser]);
    assert.deepEqual((await hole()).map((k) => [k.id, k.barzahler]), [['10892', true]]);
    assert.equal((await hole.barzahlerKarte()).get('10892'), true);
  }
});

test('#735: SER-Nummer des Barzahlers = Lexware-Nummer eines Rechnungskunden → der bleibt Rechnungskunde', async () => {
  const hole = stamm([kd(1, '7', '10093', 'Alpha'), kd(2, '10093', null, 'Perla')], ['10093']);
  assert.deepEqual((await hole()).map((k) => [k.id, k.name, k.barzahler]), [['10093', 'Alpha', false]]);
  assert.equal((await hole.barzahlerKarte()).get('10093'), false);
});

test('#735: Karte kennt auch die SER-Nummer und ausgeblendete Kunden, die Geräte bekommen davon nichts', async () => {
  const hole = stamm([kd(1, '4711', '10950'), kd(2, '4712', '10951'), kd(3, '4713', null)], ['4711', '4713'], { raus: [3] });
  assert.deepEqual(Object.fromEntries(await hole.barzahlerKarte()), { 4711: true, 4712: false, 4713: true, 10950: true, 10951: false });
  const geraet = await hole.mitStand();
  assert.deepEqual(geraet.kunden.map((k) => k.id), ['10950', '10951']);
  assert.ok(!JSON.stringify(geraet).includes('471'));
});

test('#735: Shop hängt → einmal kurz warten, dann eine Minute sofort leer; alter Stamm wird weiter gezeigt', async () => {
  const z = { warte: new Promise(() => {}) };
  const hole = stamm([kd(1, '5', '10892')], ['5'], z);
  assert.equal((await hole.barzahlerKarte({ fristMs: 20 })).size, 0);
  const start = Date.now();
  assert.equal((await hole.barzahlerKarte({ fristMs: 5000 })).size, 0);
  assert.ok(Date.now() - start < 1000, 'wartet nicht noch einmal');

  const y = {};
  const h2 = stamm([kd(1, '5', '10892')], ['5'], y);
  await h2(); y.jetzt += 11 * 60 * 1000; y.weg = true;
  assert.equal((await h2.barzahlerKarte()).get('10892'), true, 'Anzeige: abgelaufener Stamm');
  assert.equal((await h2.barzahlerKarte({ frisch: true })).size, 0, 'vor Lexware: nicht feststellbar');
});

test('#735: Schalter während des Ladens → der alte Stand bleibt nicht im Zwischenspeicher', async () => {
  let weiter; const z = { warte: new Promise((r) => { weiter = r; }) }; const markiert = new Set();
  const hole = stamm([kd(1, '5', '10892')], markiert, z);
  const laeuft = hole();
  await new Promise((r) => setImmediate(r));
  markiert.add('5'); hole.vergiss(); weiter();
  assert.equal((await laeuft)[0].barzahler, true);
  assert.equal((await hole())[0].barzahler, true);
  assert.equal(z.abrufe, 2);
});

test('#735: vor Lexware: am Shop-Kunden, über seine Nummern oder die des Belegs; ohne Stamm offen', async () => {
  const { db } = fakeDb(); // Barzahler: SER-Nummer 5
  const karte = new Map([['10892', true], ['10511', false]]);
  const ist = (kunde, kundeNr, k = karte) => bar.istKundeBarzahler({ kunde, kundeNr }, { holeKarte: async () => k, db });
  assert.equal(await ist(kd(1, '5', null), '99'), true);
  assert.equal(await ist(kd(2, '6', null), '10892'), true);
  assert.equal(await ist(kd(2, '125012', '10892'), '125012'), true, 'Beleg noch mit SER-Nummer, Kennzeichen am zweiten Shop-Kunden');
  assert.equal(await ist(kd(2, '6', '10511'), '10511'), false);
  assert.equal(await ist(kd(1, '5', null), '99', new Map()), true);
  assert.equal(await ist(kd(2, '6', '10511'), '10511', new Map()), null);
  assert.equal(await ist(null, '77'), null);
});
