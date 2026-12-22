/** Zentrale Einstellungen (/einstellungen): Rechte je Punkt, eindeutige Adressen, Weiterleitung der alten Adressen. */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { hasArea, ALL_AREAS } = require('../src/utils/permissions');

let E;
before(async () => { E = await import('../client/src/utils/einstellungen.js'); });

const sicht = (tags) => E.sichtbareEinstellungen((r) => hasArea('mitarbeiter', tags, r)).flatMap((b) => b.punkte.map((p) => p.id));
const TOUREN = ['ladebasen', 'tourvorlagen', 'stichtag'];
const WAWI = ['schalter', 'lagerorte', 'schwellen', 'lieferanten', 'abgleich'];

test('Rechte bleiben wie vorher: Gashandel ohne App-Upload und Warenwirtschaft, Backoffice ohne Warenwirtschaft, GF alles', () => {
  assert.deepEqual(sicht(['gashandel']), [...TOUREN, 'geraete', 'lagerverkauf']);
  assert.deepEqual(sicht(['backoffice']), [...TOUREN, 'geraete', 'app-version', 'lagerverkauf']);
  assert.deepEqual(sicht(['geschaeftsfuehrung']), [...TOUREN, 'geraete', 'app-version', 'lagerverkauf', ...WAWI]);
});

test('Mitarbeiter, Zeltverleih und Maschinenbau sehen keine Einstellungen', () => {
  for (const tags of [[], ['zeltverleih'], ['metallarbeiten']]) assert.deepEqual(sicht(tags), []);
});

test('Jeder Punkt hat eine eindeutige Adresse und ein bekanntes Recht', () => {
  const punkte = E.EINSTELLUNG_BEREICHE.flatMap((b) => b.punkte);
  assert.equal(new Set(punkte.map((p) => p.id)).size, punkte.length);
  for (const p of punkte) assert.ok(ALL_AREAS.includes(p.recht), `${p.id}: ${p.recht}`);
});

test('Alte Adresse /wawi/einstellungen?tab=… führt auf den passenden Punkt', () => {
  assert.equal(E.zielAusWawiTab('orte'), '/einstellungen/lagerorte');
  assert.equal(E.zielAusWawiTab('abgleich'), '/einstellungen/abgleich');
  assert.equal(E.zielAusWawiTab(null), '/einstellungen/schalter');
  const alle = new Set(E.EINSTELLUNG_BEREICHE.flatMap((b) => b.punkte.map((p) => `/einstellungen/${p.id}`)));
  for (const t of ['schalter', 'orte', 'schwellen', 'lieferanten', 'abgleich']) assert.ok(alle.has(E.zielAusWawiTab(t)));
});
