/**
 * Warenwirtschaft (#682, PR 4): Reservierungslauf mit nachgebauter Datenbank und nachgebautem Shop.
 * Geprüft: höchstens ein GET je 5 Minuten, nur GET, Shop nicht erreichbar lässt Shop-Reservierungen stehen,
 * Schalter aus hebt automatische Reservierungen auf, Verfall von Hand, nie ein Schreibzugriff auf Fahrer-Tabellen.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let db; let shopAufrufe;
function antwort(sql, werte = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  if (/^(INSERT|UPDATE|DELETE|REPLACE)\b[^]*\bfahrer_/i.test(s)) throw new Error('schreibt in Fahrer-Tabelle!');
  if (s.startsWith('SELECT schluessel, wert FROM wawi_einstellung')) return [Object.entries(db.schalter).map(([schluessel, wert]) => ({ schluessel, wert }))];
  if (s.includes('FROM gas_artikel')) return [db.artikel];
  if (s.includes('FROM lager_ort ORDER BY')) return [db.orte];
  if (s.includes("WHERE t.status IN ('entwurf', 'freigegeben')")) return [db.stopps];
  if (s.startsWith('SELECT stopp_id, artikel_nr, soll_menge FROM fahrer_stopp_position')) return [db.stoppPos];
  if (s.startsWith('SELECT bestell_id, vermerk FROM fahrer_bestell_vermerk')) return [db.vermerke || []];
  if (s.startsWith('SELECT bestell_id, ls_nummer FROM fahrer_beleg WHERE bestell_id IS NOT NULL AND storniert_am IS NULL')) return [db.pcBelege || []];
  if (s.startsWith('SELECT COALESCE(s.bestell_sperre, s.bestell_id) AS bestell_sperre FROM fahrer_stopp')) return [db.belegt.map((b) => ({ bestell_sperre: b }))];
  if (s.startsWith('SELECT s.id, s.status, t.status AS tour_status')) return [db.stoppStand];
  if (s.startsWith("SELECT wert FROM fahrer_einstellung WHERE schluessel = 'bestellungen_ab'")) return [db.bestellungenAb ? [{ wert: db.bestellungenAb }] : []];
  if (s.includes("FROM lager_reservierung WHERE quelle IN ('shop', 'tour')") && s.startsWith('SELECT id, quelle')) return [db.res.filter((r) => r.quelle !== 'hand')];
  if (s.startsWith("SELECT id FROM lager_reservierung WHERE quelle IN ('shop', 'tour') AND status = 'offen'")) return [db.res.filter((r) => r.quelle !== 'hand' && r.status === 'offen')];
  if (s.startsWith("SELECT id, quelle, faellig_am, status FROM lager_reservierung WHERE quelle = 'hand'")) return [db.res.filter((r) => r.quelle === 'hand' && r.status === 'offen')];
  if (s.startsWith('INSERT INTO lager_reservierung')) {
    db.schreibungen++;
    const [artikel_id, artikel_nr, lager_ort_id, menge, faellig_am, quelle, quelle_ref] = werte;
    const alt = db.res.find((r) => r.quelle === quelle && r.quelle_ref === quelle_ref && r.artikel_id === artikel_id);
    if (alt) Object.assign(alt, { menge: String(menge), lager_ort_id, faellig_am, status: 'offen' });
    else db.res.push({ id: db.res.length + 1, artikel_id, artikel_nr, lager_ort_id, menge: String(menge), faellig_am, quelle, quelle_ref, status: 'offen' });
    return [{}];
  }
  if (s.startsWith('UPDATE lager_reservierung')) {
    db.schreibungen++;
    if (s.includes("status = 'aufgehoben', status_grund = 'Schalter")) for (const r of db.res) { if (werte[0].includes(r.id)) r.status = 'aufgehoben'; }
    else if (s.includes("status = 'verfallen'")) for (const r of db.res) { if (werte[1].includes(r.id)) r.status = 'verfallen'; }
    else { const r = db.res.find((x) => x.id === werte[2]); r.status = werte[0]; }
    return [{}];
  }
  throw new Error(`unerwartete Abfrage: ${s}`);
}
const conn = { query: async (s, w) => antwort(s, w), beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
const pool = { query: async (s, w) => antwort(s, w), getConnection: async () => conn };
require.cache[path.join(__dirname, '..', 'src', 'db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { getPool: () => pool } };
// Shop-Client nachgebaut: zählt Aufrufe und merkt sich die Methode
const methoden = [];
require.cache[path.join(__dirname, '..', 'src', 'routes', 'api', 'finance', 'shopClient.js')] = {
  id: 'shop', filename: 'shop', loaded: true,
  exports: { shopFetch: async (pfad, opt = {}) => { methoden.push(opt.method || 'GET'); shopAufrufe++; return { ok: true, json: async () => ({ orders: db.bestellungen }) }; } },
};
const res = require('../src/services/wawiReservierung');

beforeEach(() => {
  res._vergiss(); shopAufrufe = 0;
  db = {
    schalter: { aktiv: '1', reservieren_auto: '1', standard_lager_id: '10' },
    artikel: [{ id: 1, artikel_nr: '7801100', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null }],
    orte: [{ id: 10, schluessel: 'hemhof', name: 'Hemhof', art: 'lager', ladebasis_id: 3, aktiv: 1, gezaehlt_am: '2026-12-01 08:00:00' }],
    stopps: [{ id: 71, tour_id: 7, tour_datum: '2026-12-14', ladebasis_id: 3, bestell_id: 'b2', kunde_nr: '1', kunde_name: 'A', status: 'offen' }],
    stoppPos: [{ stopp_id: 71, artikel_nr: '7801100', soll_menge: '4.00' }],
    belegt: ['b2'], stoppStand: [],
    bestellungen: [
      { id: 'b1', status: 'open', done: false, created_at: '2026-12-11T08:00:00', items: [{ product_id: '7801100', quantity: 2 }] },
      { id: 'b2', status: 'open', done: false, created_at: '2026-12-11T08:00:00', items: [{ product_id: '7801100', quantity: 4 }] },
    ],
    res: [], schreibungen: 0,
  };
});

const t0 = new Date(2026, 11, 11, 9, 0);
const nach = (min) => new Date(t0.getTime() + min * 60000);

test('erster Lauf reserviert Shop und Tour (Tour ersetzt die Bestellung), zweiter Lauf schreibt nichts und fragt den Shop nicht', async () => {
  const r1 = await res.lauf({ jetzt: t0 });
  assert.equal(r1.neu, 2);
  assert.deepEqual(db.res.map((r) => `${r.quelle}:${r.quelle_ref} ${r.menge}`).sort(), ['shop:b1 2', 'tour:71 4']);
  assert.equal(shopAufrufe, 1);
  const vorher = db.schreibungen;
  const r2 = await res.lauf({ jetzt: nach(1) });
  assert.equal(shopAufrufe, 1, 'kein zweiter GET innerhalb von 5 Minuten');
  assert.equal(r2.shopNeuGeholt, false);
  assert.equal(db.schreibungen, vorher);
  await res.lauf({ jetzt: nach(5) });
  assert.equal(shopAufrufe, 2);
  assert.deepEqual([...new Set(methoden)], ['GET'], 'nur lesen');
});

test('Shop nicht erreichbar: Shop-Reservierungen bleiben offen, auch der Fehlversuch sperrt 5 Minuten', async () => {
  await res.lauf({ jetzt: t0 });
  let versuche = 0;
  const kaputt = async () => { versuche++; throw new Error('Shop-API 502'); };
  const r = await res.lauf({ jetzt: nach(6), holen: kaputt });
  assert.equal(r.shop, 'nicht erreichbar');
  assert.ok(db.res.every((x) => x.status === 'offen'));
  await res.lauf({ jetzt: nach(7), holen: kaputt });
  assert.equal(versuche, 1);
});

test('#732: von SER akzeptiert (done, ser_status ok) wird reserviert; ausgeliefert vermerkt nicht mehr; in der Tour nur einmal', async () => {
  for (const b of db.bestellungen) Object.assign(b, { done: true, ser_status: 'ok' });
  const offen = () => db.res.filter((r) => r.status === 'offen').map((r) => `${r.quelle}:${r.quelle_ref} ${r.menge}`).sort();
  await res.lauf({ jetzt: t0 });
  assert.deepEqual(offen(), ['shop:b1 2', 'tour:71 4'], 'b2 steckt in der Tour und ist nur dort reserviert');
  // b1 kommt auch in die Tour: die Shop-Reservierung geht, die der Tour kommt
  db.belegt.push('b1');
  db.stopps.push({ ...db.stopps[0], id: 72, bestell_id: 'b1' });
  db.stoppPos.push({ stopp_id: 72, artikel_nr: '7801100', soll_menge: '2.00' });
  await res.lauf({ jetzt: nach(10) });
  assert.deepEqual(offen(), ['tour:71 4', 'tour:72 2']);
  // Stopp wieder entfernt, dann als ausgeliefert vermerkt
  db.belegt.pop(); db.stopps.pop(); db.stoppPos.pop();
  await res.lauf({ jetzt: nach(20) });
  assert.deepEqual(offen(), ['shop:b1 2', 'tour:71 4']);
  db.vermerke = [{ bestell_id: 'b1', vermerk: 'ausgeliefert' }];
  await res.lauf({ jetzt: nach(30) });
  assert.deepEqual(offen(), ['tour:71 4']);
});

test('Bestellung ausgeliefert vermerkt: Reservierung erfüllt; Tour unterwegs: erfüllt', async () => {
  await res.lauf({ jetzt: t0 });
  db.vermerke = [{ bestell_id: 'b1', vermerk: 'ausgeliefert' }];
  db.stopps = []; db.stoppStand = [{ id: 71, status: 'offen', tour_status: 'unterwegs' }];
  await res.lauf({ jetzt: nach(10) });
  assert.deepEqual(db.res.map((r) => `${r.quelle_ref} ${r.status}`).sort(), ['71 erfuellt', 'b1 erfuellt']);
});

test('Schalter aus: automatische Reservierungen aufgehoben, kein Shop-Abruf; von Hand verfällt nach 3 Tagen', async () => {
  await res.lauf({ jetzt: t0 });
  db.schalter.reservieren_auto = '0';
  db.res.push({ id: 50, quelle: 'hand', quelle_ref: 'x', artikel_id: 1, status: 'offen', faellig_am: '2026-12-07' });
  const r = await res.lauf({ jetzt: nach(10) });
  assert.equal(r.shop, 'aus');
  assert.equal(shopAufrufe, 1);
  assert.deepEqual(db.res.map((x) => `${x.quelle} ${x.status}`).sort(), ['hand verfallen', 'shop aufgehoben', 'tour aufgehoben']);
});

test('Warenwirtschaft aus: nichts', async () => {
  db.schalter.aktiv = '0';
  assert.deepEqual(await res.lauf({ jetzt: t0 }), { aus: true });
  assert.equal(shopAufrufe, 0);
});

test('Von Hand „ausgeliefert“ in der Disposition: keine Reservierung mehr', async () => {
  await res.lauf({ jetzt: new Date('2026-12-14T08:00:00') });
  const shop = db.res.filter((r) => r.quelle === 'shop' && r.status === 'offen');
  assert.ok(shop.length, 'Ausgangslage: es gibt eine Shop-Reservierung');
  db.vermerke = shop.map((r) => ({ bestell_id: r.quelle_ref, vermerk: 'ausgeliefert' }));
  await res.lauf({ jetzt: new Date('2026-12-14T08:01:00') });
  assert.equal(db.res.filter((r) => r.quelle === 'shop' && r.status === 'offen').length, 0);
});

test('#724: Bestellung mit Beleg vom PC ist nicht mehr reserviert, nach dem Storno wieder', async () => {
  db.stopps = []; db.belegt = [];
  await res.lauf({ jetzt: new Date('2026-12-14T10:00:00Z') });
  const offene = () => db.res.filter((r) => r.quelle === 'shop' && r.status === 'offen').map((r) => r.quelle_ref);
  const id = offene()[0];
  assert.ok(id);
  db.pcBelege = [{ bestell_id: id, ls_nummer: 'LS-BUERO-0001' }];
  await res.lauf({ jetzt: new Date('2026-12-14T10:01:00Z') });
  assert.ok(!offene().includes(id));
  assert.equal(db.res.find((r) => r.quelle_ref === id).status, 'erfuellt');
  db.pcBelege = [];
  await res.lauf({ jetzt: new Date('2026-12-14T10:02:00Z') });
  assert.ok(offene().includes(id));
});
