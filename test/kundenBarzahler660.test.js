/** #660: Schalter „Barzahler“ im Kundenmodul. Ohne echte Datenbank. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { barzahlerSchluessel, istBarzahler, kundeFuerApp } = require('../src/services/fahrerKundenstamm');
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
