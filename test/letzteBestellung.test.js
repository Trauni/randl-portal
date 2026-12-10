/** „Erneut bestellen“ nimmt nur Bestellungen des gewählten Kunden (Fall 1234567 / 12345678). */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const laden = () => import('../client/src/utils/letzteBestellung.js');

const kunde = { id: 'k-a', customer_number: '1234567', lexware_customer_number: '10001' };
const treffer = [
  { id: 'b-0112', customer_id: 'k-b', customer_number: '12345678', created_at: '2026-12-01T07:25:30Z' },
  { id: 'b-0911', customer_id: 'k-b', customer_number: '12345678', created_at: '2026-11-09T09:41:35Z' },
  { id: 'a-0511',   customer_id: 'k-a',   customer_number: '1234567',  created_at: '2026-11-05T00:21:34Z' },
  { id: 'a-1910',   customer_id: 'k-a',   customer_number: '1234567',  created_at: '2026-10-19T07:38:51Z' },
];

test('letzteBestellungAus: fremder Kunde mit ähnlicher Nummer wird ignoriert', async () => {
  const { letzteBestellungAus } = await laden();
  assert.equal(letzteBestellungAus(treffer, kunde).id, 'a-0511');
});

test('letzteBestellungAus: unabhängig von der Sortierung der Liste', async () => {
  const { letzteBestellungAus } = await laden();
  assert.equal(letzteBestellungAus([...treffer].reverse(), kunde).id, 'a-0511');
});

test('letzteBestellungAus: keine eigene Bestellung, kein Kunde oder keine ID → null', async () => {
  const { letzteBestellungAus } = await laden();
  assert.equal(letzteBestellungAus(treffer.slice(0, 2), kunde), null);
  assert.equal(letzteBestellungAus(treffer, null), null);
  assert.equal(letzteBestellungAus(treffer, { customer_number: '1234567' }), null);
  assert.equal(letzteBestellungAus(undefined, kunde), null);
});

test('letzteBestellungUrl: Kundennummer, sonst Lexware-Nummer, mit großem Limit', async () => {
  const { letzteBestellungUrl } = await laden();
  assert.equal(letzteBestellungUrl(kunde), '/api/finance/orders?limit=200&q=1234567');
  assert.equal(letzteBestellungUrl({ id: 'x', lexware_customer_number: '10001' }), '/api/finance/orders?limit=200&q=10001');
});
