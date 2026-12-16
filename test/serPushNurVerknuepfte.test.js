/** SER-Push aus dem Shop: nur Kunden, die schon mit SER verknüpft sind. Ohne echte Datenbank, ohne SFTP. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serVerknuepft, pruefeVerknuepfung } = require('../src/services/ser-customer-push');

const GAS = { in_ser_fvk: true, ser_geloescht: false, customer_number: '100001' };
const METALL = { in_ser_fvk: false, ser_geloescht: false, customer_number: null, metall_freigabe: true };

test('verknüpft: in SER angelegt und dort nicht gelöscht', () => {
  assert.equal(serVerknuepft(GAS), true);
  assert.equal(serVerknuepft({ in_ser_fvk: true, ser_geloescht: null }), true);
});

test('nicht verknüpft: Maschinenbau-Kunde, in SER gelöscht, unbekannt', () => {
  assert.equal(serVerknuepft(METALL), false);
  assert.equal(serVerknuepft({ in_ser_fvk: null }), false);
  assert.equal(serVerknuepft({ in_ser_fvk: true, ser_geloescht: true }), false);
  assert.equal(serVerknuepft(undefined), false);
});

test('Prüfung lässt SER-Kunden durch und lehnt alle anderen mit 409 ab', () => {
  assert.doesNotThrow(() => pruefeVerknuepfung(GAS));
  for (const kunde of [METALL, { in_ser_fvk: true, ser_geloescht: true }, null]) {
    assert.throws(() => pruefeVerknuepfung(kunde), err => err.statusCode === 409 && /nicht mit SER verknüpft/.test(err.message));
  }
});

test('Der interne Aufruf aus dem Shop prüft, der Knopf im Portal nicht', () => {
  const lies = datei => fs.readFileSync(path.join(__dirname, '..', datei), 'utf8');
  assert.match(lies('server.js'), /pushCustomerToSer\(req\.params\.id, req\.body, \{ nurVerknuepfte: true \}\)/);
  assert.match(lies('src/routes/api/finance/customers.js'), /pushCustomerToSer\(req\.params\.id, req\.body\);/);
});
