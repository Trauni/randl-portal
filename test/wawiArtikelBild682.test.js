/** Warenwirtschaft (#682, PR 8): Artikelbilder mit echtem Ordner (tmp) und nachgebauter Datenbank. */
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

let zeilen; let naechsteId;
const antwort = async (sql, werte = []) => {
  const s = sql.replace(/\s+/g, ' ');
  if (/FROM gas_artikel WHERE artikel_nr/.test(s)) return [werte[0] === '7801100' ? [{ id: 1, artikel_nr: '7801100' }] : []];
  if (/SUM\(vorschaubild\)/.test(s)) {
    const da = zeilen.filter((z) => z.artikel_id === werte[0] && !z.geloescht_am);
    return [[{ n: da.filter((z) => z.vorschaubild).length, maxR: Math.max(0, ...da.map((z) => z.reihenfolge)) }]];
  }
  if (/INSERT INTO artikel_bild/.test(s)) {
    const [artikel_id, artikel_nr, dateiname, pfad, vorschau_pfad, mime_typ, groesse_bytes, reihenfolge, vorschaubild] = werte;
    const z = { id: naechsteId++, artikel_id, artikel_nr, dateiname, pfad, vorschau_pfad, mime_typ, groesse_bytes, reihenfolge, vorschaubild, geloescht_am: null };
    zeilen.push(z);
    return [{ insertId: z.id }];
  }
  if (/SELECT \* FROM artikel_bild WHERE id = \?/.test(s)) return [zeilen.filter((z) => z.id === werte[0] && !z.geloescht_am).map((z) => ({ ...z }))];
  if (/UPDATE artikel_bild SET geloescht_am/.test(s)) { Object.assign(zeilen.find((z) => z.id === werte[2]), { geloescht_am: new Date(), vorschaubild: 0, pfad: werte[1] }); return [{}]; }
  if (/ORDER BY reihenfolge, id LIMIT 1/.test(s)) return [zeilen.filter((z) => z.artikel_id === werte[0] && !z.geloescht_am).slice(0, 1)];
  if (/UPDATE artikel_bild SET vorschaubild = 1 WHERE id/.test(s)) { zeilen.find((z) => z.id === werte[0]).vorschaubild = 1; return [{}]; }
  throw new Error(`unerwartet: ${s}`);
};
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => ({ query: antwort }) } };
const bild = require('../src/services/wawiArtikelBild');

let dir;
const datei = (name, bytes) => {
  const p = path.join(dir, '.tmp', `${Math.random()}`);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  return { path: p, originalname: name, size: bytes.length };
};
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artikelbild-')); process.env.ARTIKEL_BILD_DIR = dir; });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => { zeilen = []; naechsteId = 1; });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(56, 1)]);

test('Hochladen: der Inhalt entscheidet, falsche Endung wird richtig, Nicht-Bilder abgelehnt, erstes Bild wird Vorschaubild', async () => {
  const r = await bild.speichere('7801100', [datei('Flasche.jpg', JPEG), datei('RG-T001.jpg', PNG), datei('text.pdf', Buffer.from('%PDF-1.4')), datei('falsch.png', Buffer.from('kein Bild, nur Text')), datei('Zweite Ansicht.JPG', JPEG)], { fullName: 'Test' });
  assert.deepEqual(r.gespeichert.map((g) => g.dateiname), ['Flasche.jpg', 'RG-T001.png', 'Zweite Ansicht.JPG']);
  assert.deepEqual(r.abgelehnt.map((a) => a.grund), ['nur JPEG, PNG, WebP oder HEIC', 'Inhalt ist kein JPEG, PNG, WebP oder HEIC']);
  assert.deepEqual(zeilen.map((z) => [z.mime_typ, z.pfad.slice(-4)]), [['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/jpeg', '.jpg']]);
  assert.deepEqual(zeilen.map((z) => z.vorschaubild), [1, 0, 0]);
  assert.ok(zeilen.every((z) => z.pfad.startsWith('7801100/') && fs.existsSync(path.join(dir, z.pfad))));
  assert.deepEqual(fs.readdirSync(path.join(dir, '.tmp')), []);
});

test('Löschen ist weich: Datei nach _geloescht, das nächste Bild wird Vorschaubild', async () => {
  await bild.speichere('7801100', [datei('a.jpg', JPEG), datei('b.jpg', JPEG)], {});
  await bild.loesche(1, { fullName: 'Test' });
  assert.ok(zeilen[0].geloescht_am && zeilen[0].pfad.includes('/_geloescht/'));
  assert.ok(fs.existsSync(path.join(dir, zeilen[0].pfad)));
  assert.equal(zeilen[1].vorschaubild, 1);
  await assert.rejects(bild.oeffne(1), /nicht gefunden/);
});

test('Unbekannter Artikel und fehlende Ablage', async () => {
  await assert.rejects(bild.speichere('../etc', [datei('a.jpg', JPEG)], {}), (e) => e.status === 404);
  const alt = process.env.ARTIKEL_BILD_DIR;
  process.env.ARTIKEL_BILD_DIR = 'relativ/ordner';
  assert.throws(() => bild.basisOrdner(), (e) => e.status === 503);
  process.env.ARTIKEL_BILD_DIR = alt;
});
