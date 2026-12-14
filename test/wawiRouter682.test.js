/** Warenwirtschaft (#682, PR 1): API /api/wawi ohne Datenbank (Speicher im RAM, Regeln aus utils/wawiRegeln.js). */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const R = require('../src/utils/wawiRegeln');
const { hasArea } = require('../src/utils/permissions');
const { erstelleWawiRouter } = require('../src/routes/api/wawi');

let letzteOptionen = null; const widmannUebernommen = [];
let gespeichert; let orte; let journal; let aus; let abgleichLaeufe = 0; const handReserviert = []; let pruefungen = 0; const gesetzteSchwellen = [];
const artikel = {
  7801100: { id: 1, artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', typ: 'F', pfand_artikel_nr: '7801200', bestand_fuehren: null },
  7801200: { id: 2, artikel_nr: '7801200', bezeichnung: 'Pfand 11 kg', typ: 'P', bestand_fuehren: null },
};
const summen = (ids) => {
  const m = new Map();
  for (const z of journal) if (ids.includes(z.lagerOrtId)) { const k = `${z.artikelId}|${z.lagerOrtId}|${z.zustand}`; m.set(k, (m.get(k) || 0) + z.menge); }
  return [...m].map(([k, menge]) => { const [artikel_id, lager_ort_id, zustand] = k.split('|'); return { artikel_id, lager_ort_id, zustand, menge }; });
};
const store = {
  async schalter() { return R.wirksameSchalter(Object.entries(gespeichert).map(([schluessel, wert]) => ({ schluessel, wert })), { aus }); },
  async schalterGespeichert() { return []; },
  async setzeSchalter(k, w) { gespeichert[k] = R.pruefeSchalter(k, w); },
  async orte() { return Object.values(orte); },
  async ortUebersicht() { return {}; },
  async ortNachId(id) { return orte[id] || null; },
  async artikelMitBestand() { return Object.values(artikel); },
  async bestand() { return [{ artikel_id: 1, artikel_nr: '7801100', typ: 'F', voll: 5, leer: 2, stueck: 0 }, { artikel_id: 2, artikel_nr: '7801200', typ: 'P', voll: 0, leer: 4, stueck: 0 }]; },
  async buche(e, user, opt = {}) {
    const { vorschau } = opt;
    letzteOptionen = opt;
    let zeilen;
    if (e.art === 'inventur') ({ zeilen } = R.inventurZeilen({ ort: orte[e.lagerOrtId], gezaehlt: e.gezaehlt }, artikel, R.sollKarte(summen([e.lagerOrtId]))));
    else zeilen = R.zeilenAusBuchung(e, artikel, orte, { fuellenOrtId: 13 });
    if (!vorschau) {
      journal.push(...zeilen.map((z) => ({ ...z, von: user.fullName })));
      if (e.art === 'inventur') orte[e.lagerOrtId].gezaehlt_am = new Date();
    }
    return { zeilen };
  },
  async journal() { return { zeilen: journal.map((z, i) => ({ id: i + 1, art: 'x', artikel_nr: z.artikelNr, zustand: z.zustand, menge: z.menge, von_name: z.von, einstand_cent: 3344 })), mehr: false }; },
  async inventuren({ ortId }) { return [{ id: 5, lager_ort_id: Number(ortId) || 11, ort_name: 'Widmann', nachliefern: 6 }]; },
  async inventurMitZeilen(id) {
    if (Number(id) !== 5) return null;
    return { kopf: { id: 5, ort_name: 'Widmann', wirksam_am: new Date(2026, 11, 16, 10), gezaehlt_von: 'Sepp' }, zeilen: [{ artikel_nr: '7801100', bezeichnung: 'Propan 11 kg', zustand: 'voll', mindest: 12, gezaehlt: 8, reserviert: 2, nachliefern: 6 }] };
  },
  async zaehlReservierungen() { return new Map([[1, 2]]); },
  async oftEntnommen(b) { return [{ artikel_nr: '7801100', entnahmen: b === 'zeltverleih' ? 4 : 1 }]; },
  async legeOrtAn(e) { const w = R.pruefeOrt(e); const id = 100 + Object.keys(orte).length; orte[id] = { id, aktiv: 1, ...w }; return orte[id]; },
  async fahrzeugTexte() { return [{ fahrzeug: 'RO-DR 103', touren: 4, zuletzt: '2026-12-10' }]; },
  async geraete() { return [{ id: 9, kennung: 'L1', rolle: 'lager', bezeichnung: 'Lager-Tablet', gesperrt: false }]; },
  async aendereOrt(id, e) { if (!orte[id]) return null; Object.assign(orte[id], R.pruefeOrt(e, { neu: false })); return orte[id]; },
};

// Angemeldete Person aus dem Kopf x-test-rolle: gf, gashandel, mitarbeiter
const PERSONEN = {
  gf: { role: 'mitarbeiter', accessTags: ['geschaeftsfuehrung'], fullName: 'GF' },
  gashandel: { role: 'mitarbeiter', accessTags: ['gashandel'], fullName: 'Gashandel' },
  zelt: { role: 'mitarbeiter', accessTags: ['zeltverleih'], fullName: 'Zelt' },
  mitarbeiter: { role: 'mitarbeiter', accessTags: [], fullName: 'MA' },
};

let server; let basis;
beforeEach(() => {
  gespeichert = { aktiv: '1' }; aus = false; journal = [];
  orte = {
    10: { id: 10, name: 'Hemhof', art: 'lager', aktiv: 1, gezaehlt_am: null },
    11: { id: 11, name: 'Widmann', art: 'aussenlager', aktiv: 1, gezaehlt_am: null },
    13: { id: 13, name: 'Beim Füllen', art: 'zaehler', aktiv: 1, gezaehlt_am: null },
  };
});
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: PERSONEN[req.get('x-test-rolle')] }; next(); });
  const abgleich = {
    status: () => ({ laeuft: false, letzterLauf: null }),
    offene: async () => ({ offen: [{ quelle: 'beleg', quelle_ref: 'LS-T1-1', stand: 'uebersprungen', grund: 'Tour ohne Fahrzeug' }], zahlen: { beleg: { gebucht: 3, uebersprungen: 1 } } }),
    einLauf: async () => { abgleichLaeufe++; return { geprueft: 0 }; },
  };
  const reservierung = {
    reserviertAmOrt: async () => new Map([[1, 7], [2, 1]]),
    liste: async () => ({ zeilen: [{ id: 1, gedeckt: false, verfuegbar: 2 }], zahlen: { nichtGedeckt: 1 } }),
    status: () => ({ laeuft: false }),
    einLauf: async () => ({ neu: 0 }),
    legeAn: async (e) => { handReserviert.push(e); return { id: 9 }; },
    hebeAuf: async (id) => ({ ok: true, id }),
  };
  const warnung = {
    pruefeBald: () => { pruefungen++; },
    fuerOrt: async () => new Map([[1, { mindest: 5, melde: 10, stufe: 'mindest' }]]),
    warnungenJeOrt: async () => ({ 10: 2 }),
    uebersicht: async ({ darfEinstellungen }) => ({ kennzahlen: {}, zuErledigen: [{ key: 'abgleich', link: darfEinstellungen ? '/wawi/einstellungen?tab=abgleich' : null }] }),
    pflege: async (liste) => { if (liste !== 'leergewicht') throw new R.WawiFehler('Unbekannte Liste'); return [{ artikel_nr: '7801100' }]; },
    schwellen: async (ort) => ({ ort: { id: ort }, gruppen: [], artikel: [] }),
    setzeSchwelle: async (e) => { gesetzteSchwellen.push(e); return { ok: true }; },
  };
  const widmann = {
    vorschlag: async () => ({ ort: { id: 11 }, zeilen: [{ itemId: 1, name: 'Propan 11 kg', artikelNr: '7801100', wie: 'nummer' }], artikel: [] }),
    uebernehmen: async (z) => { widmannUebernommen.push(z); return { uebernommen: z.length, ortId: 11 }; },
  };
  const artikelDienst = {
    ekPreise: async () => ({ preise: [{ id: 1, preis_cent: 152 }], aktuellId: 1, jeGebindeCent: 1672 }),
    legeEkPreisAn: async (nr, e) => { require('../src/utils/wawiArtikelRegeln').pruefeEkPreis(e); return { id: 2 }; },
    bestand: async (nr) => ({ artikel: { artikel_nr: nr }, zeilen: [], reserviertFuer: [] }),
    flaschenkonto: async (nummern) => ({ kundeNr: nummern[0], nummern, zeilen: [] }),
    pfandartikel: async () => [],
    setzeAnfang: async () => ({ id: 3 }),
  };
  const bild = {
    MAX_BYTES: 1024, MAX_DATEIEN: 2,
    basisOrdner: () => { throw Object.assign(new Error('Bildablage nicht eingerichtet (ARTIKEL_BILD_DIR)'), { status: 503 }); },
    vorschaubilder: async () => ({ 7801100: { id: 4, anzahl: 1 } }),
    liste: async () => [], setzeVorschaubild: async () => ({ ok: true }), loesche: async () => ({ ok: true }),
    oeffne: async () => { throw Object.assign(new Error('Bild nicht gefunden'), { status: 404 }); },
  };
  app.use('/api/wawi', erstelleWawiRouter({ store, abgleich, reservierung, warnung, widmann, artikel: artikelDienst, bild, darf: (req, r) => hasArea(req.session.user.role, req.session.user.accessTags, r) }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  basis = `http://127.0.0.1:${server.address().port}/api/wawi`;
});
after(() => server.close());

const rufe = async (rolle, methode, pfad, body) => {
  const r = await fetch(basis + pfad, { method: methode, headers: { 'content-type': 'application/json', 'x-test-rolle': rolle }, body: body === undefined ? undefined : JSON.stringify(body) });
  const typ = r.headers.get('content-type') || '';
  return { status: r.status, daten: typ.includes('json') ? await r.json() : await r.text() };
};

test('Rechte: Gashandel bucht und zählt, Zeltverleih bucht, Mitarbeiter entnimmt nur, Einstellungen nur GF', () => {
  const kann = (p, r) => hasArea(PERSONEN[p].role, PERSONEN[p].accessTags, r);
  assert.equal(kann('gashandel', 'lager.buchen'), true);
  assert.equal(kann('gashandel', 'lager.inventur'), true);
  assert.equal(kann('gashandel', 'lager.einstellungen'), false);
  assert.equal(kann('zelt', 'lager.buchen'), true);
  assert.equal(kann('zelt', 'lager.inventur'), false);
  assert.equal(kann('mitarbeiter', 'lager.entnahme'), true);
  assert.equal(kann('mitarbeiter', 'lager.buchen'), false);
  assert.equal(kann('gf', 'lager.einstellungen'), true);
  assert.equal(hasArea('freelancer', [], 'lager.entnahme'), false);
  assert.equal(hasArea('mitarbeiter', ['backoffice'], 'lager.inventur'), true);
});

test('ausgeschaltet: Status antwortet, alles andere 409, Einstellungen bleiben erreichbar', async () => {
  gespeichert.aktiv = '0';
  const s = await rufe('mitarbeiter', 'GET', '/status');
  assert.equal(s.status, 200);
  assert.equal(s.daten.aktiv, false);
  assert.equal((await rufe('gf', 'GET', '/orte')).status, 409);
  assert.equal((await rufe('gf', 'GET', '/journal')).status, 409);
  assert.equal((await rufe('gf', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 10, gezaehlt: [] })).status, 409);
  assert.equal((await rufe('gf', 'GET', '/einstellungen')).status, 200);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/aktiv', { wert: '1' })).status, 200);
  assert.equal((await rufe('gf', 'GET', '/status')).daten.aktiv, true);
});

test('WAWI_AUS schlägt den Schalter', async () => {
  aus = true;
  const s = await rufe('gf', 'GET', '/status');
  assert.equal(s.daten.aktiv, false);
  assert.equal(s.daten.aus, true);
  assert.match((await rufe('gf', 'GET', '/orte')).daten.error, /WAWI_AUS/);
});

test('Einstellungen nur mit lager.einstellungen', async () => {
  assert.equal((await rufe('gashandel', 'GET', '/einstellungen')).status, 403);
  assert.equal((await rufe('gashandel', 'PUT', '/einstellungen/aktiv', { wert: '0' })).status, 403);
  assert.equal((await rufe('gashandel', 'POST', '/orte', { name: 'X', art: 'lager' })).status, 403);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/vorlauf_tage', { wert: '3' })).status, 400);
  const neu = await rufe('gf', 'POST', '/orte', { name: 'Fahrzeug 1', art: 'fahrzeug', fahrzeug: 'RO-XX 1' });
  assert.equal(neu.status, 201);
  assert.equal(neu.daten.aktiv, true);
});

test('Buchen: Mitarbeiter darf nicht, Gashandel bucht Anfangsinventur, Wareneingang und Umlagerung; Journal zeigt jede Zeile', async () => {
  assert.equal((await rufe('mitarbeiter', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 10, gezaehlt: [] })).status, 403);
  assert.equal((await rufe('zelt', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 10, gezaehlt: [] })).status, 403);
  // vor der Anfangsinventur kein Wareneingang
  const zuFrueh = await rufe('gashandel', 'POST', '/buchungen', { art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 5 }] });
  assert.equal(zuFrueh.status, 400);
  assert.match(zuFrueh.daten.error, /noch nicht gezählt/);

  assert.equal((await rufe('gashandel', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 10, gezaehlt: [{ artikelNr: '7801100', voll: 5 }, { artikelNr: '7801200', leer: 2 }] })).status, 201);
  assert.equal((await rufe('gashandel', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 11, gezaehlt: [] })).status, 201);
  const vorschau = await rufe('gashandel', 'POST', '/buchungen/vorschau', { art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 20, menge2: 2 }] });
  assert.equal(vorschau.status, 200);
  assert.equal(journal.length, 2, 'Vorschau schreibt nichts');
  assert.equal((await rufe('gashandel', 'POST', '/buchungen', { art: 'eingang', lagerOrtId: 10, positionen: [{ artikelNr: '7801100', menge1: 20, menge2: 2 }] })).status, 201);
  assert.equal((await rufe('gashandel', 'POST', '/buchungen', { art: 'umlagerung', vonOrtId: 10, nachOrtId: 11, positionen: [{ artikelNr: '7801100', menge1: 10 }] })).status, 201);

  const s = R.sollKarte(summen([10, 11, 13]));
  assert.equal(s['1|10|voll'], 15);
  assert.equal(s['2|10|leer'], 0);
  assert.equal(s['1|11|voll'], 10);
  assert.equal(s['2|13|leer'], 2);
  const j = await rufe('gashandel', 'GET', '/journal');
  assert.equal(j.daten.zeilen.length, journal.length);
  assert.ok(j.daten.zeilen.every((z) => z.von_name === 'Gashandel'));
});

test('Journal als CSV', async () => {
  journal.push({ artikelNr: '7801100', artikelId: 1, lagerOrtId: 10, zustand: 'voll', menge: 3, von: 'GF' });
  const r = await rufe('gf', 'GET', '/journal.csv');
  assert.equal(r.status, 200);
  assert.match(r.daten, /^﻿?Wann;Wirksam;Art/);
  assert.match(r.daten, /7801100;;voll;3;/);
});

test('Abgleich: Stand und Lauf nur mit lager.einstellungen, Einstellungen liefern die Geräte', async () => {
  assert.equal((await rufe('gashandel', 'GET', '/abgleich')).status, 403);
  assert.equal((await rufe('gashandel', 'POST', '/abgleich/jetzt')).status, 403);
  const a = await rufe('gf', 'GET', '/abgleich');
  assert.equal(a.status, 200);
  assert.equal(a.daten.offen[0].grund, 'Tour ohne Fahrzeug');
  const vorher = abgleichLaeufe;
  assert.equal((await rufe('gf', 'POST', '/abgleich/jetzt')).status, 200);
  assert.equal(abgleichLaeufe, vorher + 1);
  const e = (await rufe('gf', 'GET', '/einstellungen')).daten;
  assert.equal(e.geraete[0].kennung, 'L1');
  assert.equal(e.fahrzeuge[0].fahrzeug, 'RO-DR 103');
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/buchen_ab', { wert: '2026-12-15T07:30' })).status, 200);
  assert.equal(gespeichert.buchen_ab, '2026-12-15 07:30:00');
});

test('Reservierungen: lesen alle, von Hand und aufheben nur mit lager.buchen; Bestand mit reserviert und verfügbar', async () => {
  const l = await rufe('mitarbeiter', 'GET', '/reservierungen');
  assert.equal(l.status, 200);
  assert.equal(l.daten.zeilen[0].gedeckt, false);
  assert.equal(l.daten.automatisch, false);
  assert.equal((await rufe('mitarbeiter', 'POST', '/reservierungen', { artikel_nr: '7801100', menge: 1, lager_ort_id: 10 })).status, 403);
  assert.equal((await rufe('mitarbeiter', 'POST', '/reservierungen/jetzt')).status, 403);
  assert.equal((await rufe('zelt', 'POST', '/reservierungen', { artikel_nr: '7801100', menge: 1, lager_ort_id: 10 })).status, 201);
  assert.equal(handReserviert.length, 1);
  assert.equal((await rufe('gashandel', 'POST', '/reservierungen/9/aufheben')).status, 200);
  const b = await rufe('mitarbeiter', 'GET', '/bestand?ort=10');
  assert.deepEqual(b.daten.zeilen.map((z) => [z.artikel_nr, z.reserviert, z.verfuegbar]), [['7801100', 7, -2], ['7801200', 1, 3]]);
  gespeichert.aktiv = '0';
  assert.equal((await rufe('gf', 'GET', '/reservierungen')).status, 409);
  gespeichert.aktiv = '1';
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/reservieren_auto', { wert: '1' })).status, 200);
});

test('Warnungen: Übersicht, Pflegeliste, Schwellen nur mit lager.einstellungen; Prüfung nach Buchung und Reservierung', async () => {
  const u = await rufe('mitarbeiter', 'GET', '/uebersicht');
  assert.equal(u.status, 200);
  assert.equal(u.daten.zuErledigen[0].link, null, 'ohne Einstellungsrecht kein Link zum Abgleich');
  assert.equal((await rufe('gf', 'GET', '/uebersicht')).daten.zuErledigen[0].link, '/wawi/einstellungen?tab=abgleich');
  assert.equal((await rufe('mitarbeiter', 'GET', '/pflege?liste=leergewicht')).daten.artikel[0].artikel_nr, '7801100');
  assert.equal((await rufe('mitarbeiter', 'GET', '/pflege?liste=quatsch')).status, 400);
  assert.equal((await rufe('gashandel', 'GET', '/schwellen?ort=10')).status, 403);
  assert.equal((await rufe('gf', 'GET', '/schwellen?ort=10')).status, 200);
  assert.equal((await rufe('gf', 'PUT', '/schwellen', { artikel_id: 1, lager_ort_id: 10, mindest: 5 })).status, 200);
  assert.equal(gesetzteSchwellen.length, 1);
  const b = await rufe('mitarbeiter', 'GET', '/bestand?ort=10');
  assert.deepEqual([b.daten.zeilen[0].mindest, b.daten.zeilen[0].stufe], [5, 'mindest']);
  assert.equal((await rufe('mitarbeiter', 'GET', '/orte')).daten.orte.find((o) => o.id === 10).warnungen, 2);
  const vorher = pruefungen;
  await rufe('zelt', 'POST', '/reservierungen', { artikel_nr: '7801100', menge: 1, lager_ort_id: 10 });
  assert.equal(pruefungen, vorher + 1);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/warnen', { wert: '1' })).status, 200);
  assert.equal((await rufe('gashandel', 'GET', '/status')).daten.rechte.artikelBearbeiten, true);
});

test('Eigenverbrauch (PR 6): Mitarbeiter entnimmt, bucht aber keinen Abgang oder Schwund; Einstand nur mit artikel.einkauf', async () => {
  orte[10].gezaehlt_am = new Date();
  const ev = { art: 'eigenverbrauch', lagerOrtId: 10, bereich: 'zeltverleih', positionen: [{ artikelNr: '7801100', menge1: 1, menge2: 1 }] };
  assert.equal((await rufe('mitarbeiter', 'POST', '/buchungen/vorschau', ev)).status, 200);
  assert.equal((await rufe('mitarbeiter', 'POST', '/buchungen', ev)).status, 201);
  assert.equal((await rufe('mitarbeiter', 'POST', '/buchungen', { ...ev, art: 'abgang' })).status, 403);
  assert.equal((await rufe('mitarbeiter', 'POST', '/buchungen', { ...ev, art: 'schwund', grund: 'x' })).status, 403);
  assert.equal((await rufe('zelt', 'POST', '/buchungen', { ...ev, art: 'schwund', grund: 'x' })).status, 201);
  const s = await rufe('mitarbeiter', 'GET', '/status');
  assert.equal(s.daten.rechte.entnahme, true);
  assert.equal(s.daten.rechte.einkauf, false);
  const e = await rufe('mitarbeiter', 'GET', '/entnahme?bereich=zeltverleih');
  assert.equal(e.status, 200);
  assert.equal(e.daten.oft[0].entnahmen, 4);
  assert.ok(e.daten.bereiche.verwaltung);
  const j1 = await rufe('mitarbeiter', 'GET', '/journal');
  assert.ok(j1.daten.zeilen.length && j1.daten.zeilen.every((z) => !('einstand_cent' in z)), 'Mitarbeiter sieht keinen Einstand');
  const j2 = await rufe('gashandel', 'GET', '/journal');
  assert.equal(j2.daten.zeilen[0].einstand_cent, 3344);
  const c1 = await rufe('mitarbeiter', 'GET', '/journal.csv');
  assert.ok(!c1.daten.includes('Einstand') && !c1.daten.includes('33,44'));
  const c2 = await rufe('gf', 'GET', '/journal.csv');
  assert.ok(c2.daten.includes('Einstand netto €'));
});

test('Inventur (PR 7): Vorlage nur mit lager.inventur, Mindest wird beim Buchen mitgegeben, Verlauf und Markdown für alle', async () => {
  orte[11].gezaehlt_am = new Date();
  orte[11].schluessel = 'widmann';
  assert.equal((await rufe('mitarbeiter', 'GET', '/inventur/vorlage?ort=11')).status, 403);
  const v = await rufe('gashandel', 'GET', '/inventur/vorlage?ort=11');
  assert.equal(v.status, 200);
  const z = v.daten.zeilen.find((x) => x.artikel_nr === '7801100');
  assert.deepEqual([z.mindest, z.reserviert, z.soll.voll], [5, 2, 5]);
  const b = await rufe('gashandel', 'POST', '/buchungen', { art: 'inventur', lagerOrtId: 11, gezaehlt: [{ artikelNr: '7801100', voll: 5 }] });
  assert.equal(b.status, 201);
  assert.equal(letzteOptionen.mindest.get(1).mindest, 5, 'Mindest am Ort geht an buche()');
  assert.equal((await rufe('mitarbeiter', 'GET', '/inventuren?ort=11')).daten.inventuren[0].nachliefern, 6);
  assert.equal((await rufe('mitarbeiter', 'GET', '/inventuren/5')).daten.zeilen[0].nachliefern, 6);
  assert.equal((await rufe('mitarbeiter', 'GET', '/inventuren/6')).status, 404);
  const md = await rufe('mitarbeiter', 'GET', '/inventuren/5.md');
  assert.equal(md.status, 200);
  assert.match(md.daten, /Nachliefern gesamt: 6/);
});

test('Widmann (PR 7): Übernahme nur GF; Schalter widmann_neu änderbar und im Status mit Ort; Standard-Lager im Status', async () => {
  orte[11].schluessel = 'widmann';
  assert.equal((await rufe('gashandel', 'GET', '/widmann')).status, 403);
  assert.equal((await rufe('gf', 'GET', '/widmann')).daten.zeilen[0].artikelNr, '7801100');
  assert.equal((await rufe('gf', 'POST', '/widmann/uebernehmen', { zuordnung: [{ itemId: 1, artikelNr: '7801100' }] })).daten.uebernommen, 1);
  assert.equal(widmannUebernommen.length, 1);
  let s = await rufe('gashandel', 'GET', '/status');
  assert.deepEqual(s.daten.widmann, { neu: false, ortId: null });
  assert.equal(s.daten.standardLagerId, null);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/widmann_neu', { wert: '1' })).status, 200);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/standard_lager_id', { wert: '10' })).status, 200);
  s = await rufe('gashandel', 'GET', '/status');
  assert.deepEqual(s.daten.widmann, { neu: true, ortId: 11 });
  assert.equal(s.daten.standardLagerId, 10, 'PR 6: Standard-Lager kommt aus den Schaltern');
});

test('PR 8: Bilder lesen alle mit Artikelstamm, ändern nur mit artikel.bearbeiten; fehlende Ablage 503, fehlendes Bild 404', async () => {
  assert.equal((await rufe('mitarbeiter', 'GET', '/bilder')).daten.bilder[7801100].id, 4);
  assert.equal((await rufe('mitarbeiter', 'DELETE', '/bilder/4')).status, 403);
  assert.equal((await rufe('mitarbeiter', 'POST', '/artikel/7801100/bilder')).status, 403);
  assert.equal((await rufe('gashandel', 'DELETE', '/bilder/4')).status, 200);
  const up = await rufe('gashandel', 'POST', '/artikel/7801100/bilder');
  assert.equal(up.status, 503);
  assert.match(up.daten.error, /ARTIKEL_BILD_DIR/);
  assert.equal((await rufe('mitarbeiter', 'GET', '/bilder/99')).status, 404);
  // Bilder gehören zum Stamm: auch bei ausgeschalteter Warenwirtschaft
  gespeichert.aktiv = '0';
  assert.equal((await rufe('mitarbeiter', 'GET', '/bilder')).status, 200);
});

test('PR 8: eigener Einkaufspreis nur mit artikel.einkauf, Eingabe geprüft', async () => {
  assert.equal((await rufe('zelt', 'GET', '/artikel/7801100/ek-preise')).status, 403);
  assert.equal((await rufe('mitarbeiter', 'POST', '/artikel/7801100/ek-preise', { preis: '1,52', gueltig_ab: '2026-12-11' })).status, 403);
  assert.equal((await rufe('gashandel', 'GET', '/artikel/7801100/ek-preise')).daten.jeGebindeCent, 1672);
  assert.equal((await rufe('gashandel', 'POST', '/artikel/7801100/ek-preise', { preis: '1,52', basis: 'kg', gueltig_ab: '2026-12-11' })).status, 201);
  assert.equal((await rufe('gashandel', 'POST', '/artikel/7801100/ek-preise', { preis: 'x', gueltig_ab: '2026-12-11' })).status, 400);
});

test('PR 8: Flaschenkonto nur für Gashandel oder wer bucht, Anfangsstand mit lager.buchen, alles hinter „aktiv“', async () => {
  gespeichert.flaschenkonto = '1';
  assert.equal((await rufe('mitarbeiter', 'GET', '/flaschenkonto?kunde=10023')).status, 403);
  const k = await rufe('gashandel', 'GET', '/flaschenkonto?kunde=10023&kunde=K-7');
  assert.deepEqual(k.daten.nummern, ['10023', 'K-7']);
  assert.equal((await rufe('zelt', 'POST', '/flaschenkonto/anfang', {})).status, 201);
  assert.equal((await rufe('mitarbeiter', 'POST', '/flaschenkonto/anfang', {})).status, 403);
  assert.equal((await rufe('mitarbeiter', 'GET', '/artikel/7801100/bestand')).status, 200);
  gespeichert.aktiv = '0';
  assert.equal((await rufe('gashandel', 'GET', '/flaschenkonto?kunde=10023')).status, 409);
});

test('#685: Schalter „flaschenkonto“ – Standard aus, änderbar, im Status; aus sperrt Lesen und Anfangsstand', async () => {
  let s = await rufe('gashandel', 'GET', '/status');
  assert.equal(s.daten.flaschenkonto, false, 'Standard aus');
  const aus = await rufe('gashandel', 'GET', '/flaschenkonto?kunde=10023');
  assert.equal(aus.status, 409);
  assert.match(aus.daten.error, /Flaschenkonto ist ausgeschaltet/);
  assert.equal((await rufe('gashandel', 'GET', '/flaschenkonto/pfandartikel')).status, 409);
  assert.equal((await rufe('zelt', 'POST', '/flaschenkonto/anfang', {})).status, 409);
  assert.equal((await rufe('mitarbeiter', 'GET', '/flaschenkonto?kunde=10023')).status, 403, 'ohne Recht weiter 403');
  assert.equal((await rufe('gashandel', 'PUT', '/einstellungen/flaschenkonto', { wert: '1' })).status, 403, 'nur Geschäftsführung');
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/flaschenkonto', { wert: 'ja' })).status, 400);
  assert.equal((await rufe('gf', 'PUT', '/einstellungen/flaschenkonto', { wert: '1' })).status, 200);
  s = await rufe('gashandel', 'GET', '/status');
  assert.equal(s.daten.flaschenkonto, true);
  assert.equal((await rufe('gashandel', 'GET', '/flaschenkonto?kunde=10023')).status, 200);
  gespeichert.aktiv = '0';
  assert.equal((await rufe('gashandel', 'GET', '/status')).daten.flaschenkonto, false, 'Warenwirtschaft aus schlägt den Schalter');
});

test('PR 8d: „nur für“ – nur gelistete Personen sehen die Warenwirtschaft, Läufe und Einstellungen bleiben unberührt', async () => {
  // PERSONEN haben keinen username: über fullName geht es nicht, also Benutzer mit username ergänzen
  PERSONEN.gf.username = 'klaus'; PERSONEN.gashandel.username = 'sepp'; PERSONEN.gashandel.email = 'Sepp@Randl.de';
  try {
    // sich selbst aussperren geht nicht
    const aus = await rufe('gf', 'PUT', '/einstellungen/nur_fuer', { wert: 'sepp' });
    assert.equal(aus.status, 400);
    assert.match(aus.daten.error, /klaus/);
    assert.equal((await rufe('gf', 'PUT', '/einstellungen/nur_fuer', { wert: 'Klaus, sepp@randl.de' })).status, 200);
    assert.equal(gespeichert.nur_fuer, 'klaus, sepp@randl.de');
    const ich = await rufe('gf', 'GET', '/status');
    assert.equal(ich.daten.aktiv, true);
    assert.equal(ich.daten.testphase, true);
    assert.equal(ich.daten.ich, 'klaus');
    assert.equal((await rufe('gashandel', 'GET', '/status')).daten.aktiv, true);   // über die E-Mail
    const andere = await rufe('zelt', 'GET', '/status');
    assert.equal(andere.daten.aktiv, false);
    assert.equal((await rufe('zelt', 'GET', '/orte')).status, 409);
    assert.equal((await rufe('gf', 'GET', '/orte')).status, 200);
    assert.equal((await rufe('gf', 'GET', '/einstellungen')).status, 200);
    // leer = wieder alle
    assert.equal((await rufe('gf', 'PUT', '/einstellungen/nur_fuer', { wert: '' })).status, 200);
    assert.equal((await rufe('zelt', 'GET', '/status')).daten.aktiv, true);
    assert.equal((await rufe('gf', 'PUT', '/einstellungen/nur_fuer', { wert: 'klaus; <script>' })).status, 400);
  } finally {
    delete PERSONEN.gf.username; delete PERSONEN.gashandel.username; delete PERSONEN.gashandel.email;
  }
});
