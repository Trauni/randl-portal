/** Helle und dunkle Ansicht des mobilen Portals (client-mobile/src/utils/theme.js). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const laden = () => import(pathToFileURL(path.join(__dirname, '../client-mobile/src/utils/theme.js')));

function umgebung(speicher) {
  const meta = { setAttribute(_, wert) { this.content = wert; } };
  global.document = { documentElement: { dataset: {} }, querySelector: () => meta };
  global.localStorage = speicher;
  return meta;
}
const merker = (start = {}) => {
  const d = { ...start };
  return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; } };
};

test('Mobiles Portal startet hell, auch wenn der PC dunkel eingestellt ist', async () => {
  const { gespeichertesTheme } = await laden();
  umgebung(merker({ theme: 'dark' }));
  assert.equal(gespeichertesTheme(), 'hell');
});

test('Umschalten setzt Ansicht und Leistenfarbe und merkt sich die Wahl', async () => {
  const { gespeichertesTheme, setzeTheme } = await laden();
  const meta = umgebung(merker());
  assert.equal(setzeTheme('dunkel'), 'dunkel');
  assert.equal(document.documentElement.dataset.theme, 'dunkel');
  assert.equal(meta.content, '#111520');
  assert.equal(gespeichertesTheme(), 'dunkel');
  setzeTheme('hell');
  assert.equal(meta.content, '#ffffff');
  assert.equal(gespeichertesTheme(), 'hell');
});

test('Ohne Browser-Speicher bleibt das Portal benutzbar', async () => {
  const { gespeichertesTheme, setzeTheme } = await laden();
  const kaputt = () => { throw new Error('gesperrt'); };
  umgebung({ getItem: kaputt, setItem: kaputt });
  assert.equal(gespeichertesTheme(), 'hell');
  assert.equal(setzeTheme('dunkel'), 'dunkel');
});
