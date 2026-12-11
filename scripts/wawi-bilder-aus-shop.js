/**
 * #682 PR 8b: Shop-Produktbilder einmal in die Artikelbilder (ARTIKEL_BILD_DIR) kopieren.
 *
 *   node scripts/wawi-bilder-aus-shop.js               Vorschau, schreibt nichts
 *   node scripts/wawi-bilder-aus-shop.js --ausfuehren  kopiert die gezeigten Bilder
 *
 * Quelle wie die Seite „Bilder hochladen“: hochgeladene Bilder (shop-content/img/products, wenn in der CMS-Config geführt)
 * vor den Standardbildern des Shops (frontend/public/products). Der Shop wird nur gelesen, die Dateien dort bleiben, wie sie sind.
 * Artikel, die schon ein Artikelbild haben, werden übersprungen; der Lauf lässt sich wiederholen.
 * Danach laufen Shop und Portal getrennt: eine Änderung im Shop kommt im Portal nicht mehr an.
 */
require('dotenv').config({ override: true });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getPool } = require('../src/db');
const { IMG_DIR, CONFIG_PATH, readJson } = require('../src/utils/shopContent');
const bild = require('../src/services/wawiArtikelBild');
const { planeBildUebernahme, dateiListe } = require('../src/utils/wawiBildUebernahme');

const STD_DIR = process.env.SHOP_STD_DIR || '/srv/docker/gas-webshop/frontend/public';
const jpgs = (dir) => {
  try { return fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f) && !/\.orig\.jpe?g$/i.test(f)).map((name) => ({ name, pfad: path.join(dir, name) })); } catch { return []; }
};

(async () => {
  const ausfuehren = process.argv.includes('--ausfuehren');
  const basis = bild.basisOrdner();   // bricht ab, wenn ARTIKEL_BILD_DIR fehlt
  const db = getPool();
  const standard = jpgs(path.join(STD_DIR, 'products'));
  const hochgeladen = jpgs(path.join(IMG_DIR, 'products'));
  const versionen = (readJson(CONFIG_PATH) || {}).images || {};
  const [stamm] = await db.query('SELECT id, artikel_nr FROM gas_artikel');
  const [mit] = await db.query('SELECT DISTINCT artikel_id FROM artikel_bild WHERE geloescht_am IS NULL');
  const plan = planeBildUebernahme(dateiListe(standard, hochgeladen, versionen), stamm, new Set(mit.map((r) => Number(r.artikel_id))));

  console.log(`Shop-Bilder: ${standard.length} Standard (${STD_DIR}/products), ${hochgeladen.length} hochgeladen (${IMG_DIR}/products)`);
  console.log(`Zu übernehmen: ${plan.zeilen.length}\n`);
  for (const z of plan.zeilen) console.log(`    ${z.artikel_nr.padEnd(10)} ← ${z.datei} (${z.quelle})`);
  if (plan.schonBild.length) console.log(`\nHaben schon ein Artikelbild, bleiben: ${plan.schonBild.join(', ')}`);
  if (plan.doppelt.length) console.log(`\nZweites Bild für denselben Artikel, übersprungen:\n    ${plan.doppelt.join('\n    ')}`);
  if (plan.ohneArtikel.length) console.log(`\nKein Artikel im Stamm, übersprungen: ${plan.ohneArtikel.join(', ')}`);
  if (!ausfuehren) { console.log('\nNichts geändert. Zum Kopieren mit --ausfuehren wiederholen.'); process.exit(0); }

  // Kopie nach .tmp, dann wie ein Hochladen (Typprüfung, Vorschau 640 px, Eintrag). Das Original im Shop bleibt.
  const tmp = path.join(basis, '.tmp');
  fs.mkdirSync(tmp, { recursive: true });
  let ok = 0;
  for (const z of plan.zeilen) {
    const ziel = path.join(tmp, crypto.randomBytes(12).toString('hex'));
    fs.copyFileSync(z.pfad, ziel);
    const r = await bild.speichere(z.artikel_nr, [{ path: ziel, originalname: z.datei, size: fs.statSync(ziel).size }], { fullName: 'Übernahme aus dem Shop (#682)' });
    if (r.gespeichert.length) ok++;
    else console.log(`    nicht übernommen: ${z.datei} (${r.abgelehnt.map((a) => a.grund).join(', ')})`);
  }
  console.log(`\nÜbernommen: ${ok} von ${plan.zeilen.length}.`);
  process.exit(0);
})().catch((e) => { console.error('Fehler:', e.message); process.exit(1); });
