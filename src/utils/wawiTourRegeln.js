/**
 * Warenwirtschaft (#682, PR 3): Abgleich der Touren gegen das Lagerjournal. Reine Funktionen ohne Datenbank.
 *
 * Soll je Tour (quelle = 'tour', quelle_ref = Tour-ID), in vier Teilen, damit das Journal lesbar bleibt:
 *   Ladung      Tour unterwegs oder beendet (oder nach dem Start storniert): Soll-Mengen der nicht stornierten Stopps
 *               von der Ladebasis aufs Fahrzeug
 *   Zuladung    Ereignisse tour.zugeladen: Ware von der Ladebasis aufs Fahrzeug, abgegebenes Leergut vom Fahrzeug zur Ladebasis
 *   Tausch      Ereignisse stopp.tausch (#734): volle Flaschen gehen vom Fahrzeug ab, defekte kommen dazu
 *   Rückladung  Büro-Check gesetzt („Fahrzeug abgeladen“) oder Tour nach dem Start storniert: was nach Ladung, Zuladung, Tausch und
 *               Belegen der Tour (Lieferscheine und Quittungen, #736) noch auf dem Fahrzeug ist, zurück zur Ladebasis. Damit ist die Summe der Tour am
 *               Fahrzeug danach null. Büro-Check gelöscht = Soll ohne Rückladung, die Differenz bucht sie zurück.
 *
 * Gerechnet wird die Rückladung aus denselben Zeilen wie im Journal (nicht aus den auf null gekappten Werten der
 * Fahrzeugansicht). Im Normalfall ist sie gleich rechneBestand() aus fahrerBestand.js; weicht sie ab (mehr geliefert
 * als geladen), meldet vergleicheMitFahrzeugansicht() das als Hinweis.
 *
 * Zustände wie überall (wawiRegeln.js): Füllung voll, Leergut am Pfandartikel, Pfandartikel leer, sonst Stück.
 */
const { fuehrtBestand, leergutArtikelNr, hatBestand, kannDefekt, tauschMengen } = require('./wawiRegeln');
const { alterOrtDerQuittung, sollAusBeleg, fahrzeugSchluessel } = require('./wawiAbgleichRegeln');
const { zuladungenAnsicht } = require('../services/fahrerZuladungen');
const { rechneBestand } = require('../services/fahrerBestand');

const runde = (n) => Math.round(n * 100) / 100;
const zahl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));
const schluessel = (z) => `${z.teil}|${z.artikelId}|${z.lagerOrtId}|${z.zustand}`;
const TEILE = { ladung: 'Ladung', zuladung: 'Zuladung', tausch: 'Tausch defekt', rueckladung: 'Rückladung' };

/** Wurde die Tour geladen? Unterwegs oder beendet; storniert nur, wenn sie vorher gestartet war. */
const istGeladen = (t) => t.status === 'unterwegs' || t.status === 'beendet' || (t.status === 'storniert' && !!t.gestartet_am);
/** Ist die Rückladung fällig? Büro-Check, oder nach dem Start storniert (dann gibt es keinen Büro-Check). */
const istAbgeladen = (t) => !!t.buero_check_am || (t.status === 'storniert' && !!t.gestartet_am);

/** Beginn der Tour für den Abgleich: der Start am Tablet, sonst das Tourdatum. */
const tourStart = (t) => t.gestartet_am || t.datum;
/** Wurde der Lagerort erst nach dem Tourstart gezählt? Dann steckt die Wirkung der Ladung schon in der Zählung. */
const nachStartGezaehlt = (ort, tour) => !!(ort?.gezaehlt_am && tourStart(tour) && new Date(tourStart(tour)) < new Date(ort.gezaehlt_am));

/** Lagerorte der Tour, oder ein Grund, warum es sie nicht gibt. */
function orteVonTour(tour, kontext) {
  if (!String(tour.fahrzeug || '').trim()) return { grund: 'Tour ohne Fahrzeug' };
  const fahrzeug = kontext.fahrzeugOrte.get(fahrzeugSchluessel(tour.fahrzeug));
  if (!fahrzeug) return { grund: `Fahrzeug „${tour.fahrzeug}“ ist keinem Lagerort zugeordnet` };
  if (!tour.ladebasis_id) return { grund: 'Tour ohne Ladebasis' };
  const basis = kontext.ladebasisOrte.get(Number(tour.ladebasis_id));
  if (!basis) return { grund: `Ladebasis ${tour.ladebasis_id} hat keinen Lagerort` };
  for (const o of [fahrzeug, basis]) {
    if (!o.aktiv) return { grund: `${o.name} ist deaktiviert` };
    if (hatBestand(o) && !o.gezaehlt_am) return { grund: `${o.name} ist noch nicht gezählt (Anfangsinventur fehlt)` };
  }
  return { fahrzeug, basis };
}

/** Belege, die am Fahrzeug abgehen: alle außer Quittungen, die vor #736 schon an einem Lager gebucht wurden. */
const amFahrzeugGebucht = (belege, kontext) => (belege || []).filter((b) => !alterOrtDerQuittung(b, b.ist, kontext, b.grund));

/**
 * Soll einer Tour.
 * tour:       { id, status, fahrzeug, ladebasis_id, gestartet_am, buero_check_am }
 * stopps:     [{ status, positionen: [{ artikel_nr, soll_menge }] }]
 * zuladungen: Zeilen aus fahrer_ereignis (tour.zugeladen, status ok): [{ uuid, geraet_zeit, payload }]
 * belege:     Belege der Tour mit Positionen: [{ ...beleg, positionen: [...], ist, grund: Journalzeilen und Vermerk des Beleg-Abgleichs (nur Quittungen) }]
 * tausche:    getauschte Defekte der Tour (#734): [{ zeit, positionen: [{ artikel_nr, voll, defekt }] }]
 * artikel, kontext wie in wawiAbgleichRegeln (kontext zusätzlich ladebasisOrte: Map(ladebasis_id → Ort))
 * @returns { zeilen: [{ teil, artikelId, artikelNr, lagerOrtId, zustand, menge }], grund, offen, orte }
 */
function sollAusTour({ tour, stopps, zuladungen, belege, tausche }, artikel, kontext) {
  if (!istGeladen(tour)) return { zeilen: [], grund: null, offen: [], orte: null };
  const { fahrzeug, basis, grund } = orteVonTour(tour, kontext);
  if (grund) return { zeilen: [], grund, offen: [], orte: null };

  const summe = new Map();
  const plus = (teil, a, ortId, zustand, menge) => {
    if (!menge) return;
    const z = { teil, artikelId: a.id, artikelNr: a.artikel_nr, lagerOrtId: ortId, zustand, menge: 0 };
    const k = schluessel(z);
    const alt = summe.get(k) || z;
    alt.menge = runde(alt.menge + menge);
    summe.set(k, alt);
  };
  const offen = new Set();
  const artikelVon = (nr) => {
    const n = nr == null ? '' : String(nr).trim();
    if (!n) return null;
    const a = artikel[n];
    if (!a) { offen.add(`Artikel ${n} nicht im Stamm`); return null; }
    return fuehrtBestand(a) ? a : null;
  };
  // Ware von → nach: Füllung voll, Pfandartikel leer, sonst Stück
  const ware = (teil, a, von, nach, m) => {
    const zustand = a.typ === 'F' ? 'voll' : a.typ === 'P' ? 'leer' : 'stueck';
    plus(teil, a, von, zustand, -m); plus(teil, a, nach, zustand, m);
  };
  // Leergut einer Position von → nach, am Leergut-Artikel
  const leergut = (teil, a, von, nach, m) => {
    if (!m) return;
    if (a.typ === 'P') { plus(teil, a, von, 'leer', -m); plus(teil, a, nach, 'leer', m); return; }
    if (a.typ !== 'F') return;
    const l = artikel[leergutArtikelNr(a)];
    if (!l) { offen.add(`Pfandartikel ${leergutArtikelNr(a)} von ${a.artikel_nr} nicht im Stamm`); return; }
    if (!fuehrtBestand(l)) return;   // Pfand ohne Bestand: Leergut wird nicht gezählt
    plus(teil, l, von, 'leer', -m); plus(teil, l, nach, 'leer', m);
  };

  // Ladung
  for (const s of stopps) {
    if (s.status === 'storniert') continue;
    for (const p of s.positionen || []) {
      const a = artikelVon(p.artikel_nr);
      if (a) ware('ladung', a, basis.id, fahrzeug.id, zahl(p.soll_menge));
    }
  }
  // Zuladung (Summe aller gebuchten Ereignisse, gelesen wie in der Fahrzeugansicht)
  const zu = zuladungenAnsicht(zuladungen || []);
  for (const z of zu.summe) {
    const a = artikelVon(z.artikelNr);
    if (!a) continue;
    ware('zuladung', a, basis.id, fahrzeug.id, z.zugeladen);
    leergut('zuladung', a, fahrzeug.id, basis.id, z.leergutAb);
  }
  // Tausch: volle bleiben beim Kunden, defekte kommen aufs Fahrzeug; die Mengen sind unabhängig
  for (const t of tausche || []) {
    for (const p of t.positionen || []) {
      const a = artikelVon(p.artikel_nr);
      if (!a) continue;
      if (!kannDefekt(a)) { offen.add(`Tausch: ${a.artikel_nr} ist keine Füllung`); continue; }
      for (const [zustand, m] of tauschMengen(zahl(p.voll), zahl(p.defekt))) plus('tausch', a, fahrzeug.id, zustand, m);
    }
  }
  // Rückladung: Rest der Tour am Fahrzeug (Ladung + Zuladung + Tausch + Belege) zurück zur Ladebasis
  if (istAbgeladen(tour)) {
    const rest = new Map();
    const dazu = (artikelId, artikelNr, zustand, m) => {
      const k = `${artikelId}|${zustand}`;
      const r = rest.get(k) || { artikelId, artikelNr, zustand, menge: 0 };
      r.menge = runde(r.menge + m);
      rest.set(k, r);
    };
    for (const z of summe.values()) if (z.lagerOrtId === fahrzeug.id) dazu(z.artikelId, z.artikelNr, z.zustand, z.menge);
    const ktx = { ...kontext, fahrzeugOrte: new Map([[fahrzeugSchluessel(tour.fahrzeug), fahrzeug]]) };
    for (const b of amFahrzeugGebucht(belege, kontext)) {
      const s = sollAusBeleg({ ...b, tour_id: tour.id, fahrzeug: tour.fahrzeug }, b.positionen || [], artikel, ktx);
      s.offen.forEach((o) => offen.add(o));
      for (const z of s.zeilen) if (z.lagerOrtId === fahrzeug.id) dazu(z.artikelId, z.artikelNr, z.zustand, z.menge);
    }
    for (const r of rest.values()) {
      if (!r.menge) continue;
      plus('rueckladung', { id: r.artikelId, artikel_nr: r.artikelNr }, fahrzeug.id, r.zustand, -r.menge);
      plus('rueckladung', { id: r.artikelId, artikel_nr: r.artikelNr }, basis.id, r.zustand, r.menge);
    }
  }
  return { zeilen: [...summe.values()].filter((z) => z.menge), grund: null, offen: [...offen], orte: { fahrzeug, basis } };
}

/** Differenz Soll minus Ist je Teil, Artikel, Ort, Zustand. ist: [{ grund (= Teil-Name), artikel_id, artikel_nr, lager_ort_id, zustand, menge }] */
function differenzTour(soll, ist) {
  const teilVonName = Object.fromEntries(Object.entries(TEILE).map(([k, v]) => [v, k]));
  const m = new Map();
  for (const z of soll) m.set(schluessel(z), { ...z });
  for (const r of ist) {
    const z = { teil: teilVonName[r.grund] || r.grund, artikelId: Number(r.artikel_id), artikelNr: r.artikel_nr, lagerOrtId: Number(r.lager_ort_id), zustand: r.zustand };
    const k = schluessel(z);
    const alt = m.get(k) || { ...z, menge: 0 };
    alt.menge = runde(alt.menge - zahl(r.menge));
    m.set(k, alt);
  }
  return [...m.values()].filter((z) => z.menge);
}

/**
 * Vergleich der Rückladung mit der Fahrzeugansicht des Büros (rechneBestand, #639): voll je Füllung und Leergut je
 * Leergut-Artikel. Zubehör zählt dort nicht und wird hier nicht verglichen. Liefert Hinweise, leer = gleich.
 */
function vergleicheMitFahrzeugansicht({ stopps, zuladungen, belege, tausche }, artikel, rueckladung, fahrzeugId) {
  const geliefert = new Map();
  for (const b of belege || []) {
    if (b.storniert_am) continue;
    for (const p of b.positionen || []) {
      if (!p.artikel_nr) continue;
      const g = geliefert.get(p.artikel_nr) || { artikelNr: p.artikel_nr, geliefert: 0, leergut: 0 };
      g.geliefert += zahl(p.geliefert_korr ?? p.geliefert);
      g.leergut += zahl(p.leergut_korr ?? p.leergut);
      geliefert.set(p.artikel_nr, g);
    }
  }
  const ansicht = rechneBestand({
    stopps: stopps.map((s) => ({ status: s.status, positionen: (s.positionen || []).map((p) => ({ artikelNr: p.artikel_nr, soll: zahl(p.soll_menge) })) })),
    zugeladen: zuladungenAnsicht(zuladungen || []).summe,
    geliefert: [...geliefert.values()],
    getauscht: (tausche || []).flatMap((t) => t.positionen || []).map((p) => ({ artikelNr: p.artikel_nr, voll: zahl(p.voll), defekt: zahl(p.defekt) })),
    artikel,
  });
  const erwartet = new Map();   // 'nr|zustand' → Menge laut Fahrzeugansicht
  const add = (nr, zustand, m) => { if (m) erwartet.set(`${nr}|${zustand}`, (erwartet.get(`${nr}|${zustand}`) || 0) + m); };
  for (const x of ansicht.zeilen) {
    const a = x.artikelNr == null ? null : artikel[x.artikelNr];
    if (!a || !fuehrtBestand(a) || (a.typ !== 'F' && a.typ !== 'P')) continue;
    if (a.typ === 'F') { add(a.artikel_nr, 'voll', x.voll); add(a.artikel_nr, 'defekt', x.defekt); if (fuehrtBestand(artikel[leergutArtikelNr(a)])) add(leergutArtikelNr(a), 'leer', x.leergut); }
    else add(a.artikel_nr, 'leer', x.voll + x.leergut);
  }
  const ist = new Map();
  for (const z of rueckladung) {
    if (z.lagerOrtId !== fahrzeugId) continue;
    const a = artikel[z.artikelNr];
    if (!a || z.zustand === 'stueck') continue;
    ist.set(`${z.artikelNr}|${z.zustand}`, (ist.get(`${z.artikelNr}|${z.zustand}`) || 0) - z.menge);
  }
  const hinweise = [];
  for (const k of new Set([...erwartet.keys(), ...ist.keys()])) {
    const e = runde(erwartet.get(k) || 0); const i = runde(ist.get(k) || 0);
    if (e !== i) { const [nr, zustand] = k.split('|'); hinweise.push(`${nr} ${zustand}: Rückladung ${i}, Fahrzeugansicht ${e}`); }
  }
  return hinweise.sort();
}

/** Art im Journal. Ein weiterer Tausch auf derselben Tour ist wieder ein Tausch, nur die Gegenrichtung ist eine Korrektur. */
function artVon(z, schonGebucht) {
  if (z.teil === 'tausch') return (z.zustand === 'defekt') === (z.menge > 0) ? 'tausch' : 'korrektur';
  return schonGebucht.has(TEILE[z.teil]) ? 'korrektur' : 'umlagerung';
}

/**
 * Eine Tour komplett: Soll, Differenz, Zeitpunkte, Stand.
 * @returns { zeilen: [{ ..., teil }], stand, grund, wirksam: { teil → Zeit } , art }
 */
function abgleichTour(daten, artikel, kontext, ist, jetzt = new Date()) {
  const { tour } = daten;
  const start = tourStart(tour);
  // Ein Fahrzeug, das erst nach dem Tourstart gezählt wurde, hat die Tour schon in der Zählung
  const fz = String(tour.fahrzeug || '').trim() ? kontext.fahrzeugOrte.get(fahrzeugSchluessel(tour.fahrzeug)) : null;
  if (nachStartGezaehlt(fz, tour) && !ist.some((r) => zahl(r.menge))) {
    return { zeilen: [], stand: 'gebucht', grund: `vor der Zählung von ${fz.name} gestartet, nicht gebucht`, art: null, wirksam: {} };
  }
  const s = sollAusTour(daten, artikel, kontext);
  if (s.grund) return { zeilen: [], stand: 'uebersprungen', grund: s.grund, art: null, wirksam: {} };
  const zeilen = differenzTour(s.zeilen, ist);
  const hinweise = [...s.offen];
  if (s.orte && istAbgeladen(tour) && !s.offen.length) {
    const rueck = s.zeilen.filter((z) => z.teil === 'rueckladung');
    const belege = amFahrzeugGebucht(daten.belege, kontext);
    hinweise.push(...vergleicheMitFahrzeugansicht({ ...daten, belege }, artikel, rueck, s.orte.fahrzeug.id));
    // Alte Buchung an einem anderen Lager als der Ladebasis: dort fehlt die Ware, an der Ladebasis steht sie zu viel
    for (const b of daten.belege || []) {
      const alt = alterOrtDerQuittung(b, b.ist, kontext, b.grund);
      if (alt && alt.id !== s.orte.basis.id && b.ist?.length) hinweise.push(`${b.ls_nummer} ist noch von ${alt.name} abgebucht statt vom Fahrzeug, Bestand dort und an ${s.orte.basis.name} prüfen`);
    }
  }
  const schonGebucht = new Set(ist.filter((r) => zahl(r.menge)).map((r) => r.grund));
  const letzteZuladung = (daten.zuladungen || []).map((z) => z.geraet_zeit).filter(Boolean).sort().pop();
  const letzterTausch = Math.max(0, ...(daten.tausche || []).map((t) => new Date(t.zeit || 0).getTime()));
  const wirksam = {
    ladung: schonGebucht.has(TEILE.ladung) ? jetzt : start,
    zuladung: schonGebucht.has(TEILE.zuladung) ? (letzteZuladung || jetzt) : (letzteZuladung || start),
    tausch: letzterTausch ? new Date(letzterTausch) : jetzt,
    rueckladung: schonGebucht.has(TEILE.rueckladung) || !tour.buero_check_am ? jetzt : tour.buero_check_am,
  };
  return {
    zeilen: zeilen.map((z) => ({ ...z, art: artVon(z, schonGebucht), grundText: TEILE[z.teil] })),
    stand: s.offen.length ? 'teilweise' : 'gebucht',
    grund: hinweise.length ? hinweise.join('; ').slice(0, 500) : null,
    wirksam,
  };
}

/** Ladebasis → Lagerort für den Kontext. */
function ladebasisOrte(orte) {
  const m = new Map();
  for (const o of orte) if (o.ladebasis_id) m.set(Number(o.ladebasis_id), o);
  return m;
}

module.exports = { sollAusTour, differenzTour, abgleichTour, vergleicheMitFahrzeugansicht, ladebasisOrte, nachStartGezaehlt, orteVonTour, istGeladen, istAbgeladen, TEILE };
