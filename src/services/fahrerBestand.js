/**
 * Fahrzeugbestand einer Tour fürs Büro (#639), gerechnet wie in der Fahrer-App (bestand() in fahrer-app/www/app.js):
 *
 *   geladen  = Soll aller nicht stornierten Stopps (Ladeliste) + unterwegs zugeladen (tour.zugeladen, #616)
 *   voll     = geladen − geliefert laut Belegen, mindestens 0
 *              und beim Tausch hingestellt (stopp.tausch, #734)
 *   defekt   = beim Tausch mitgenommene defekte Flaschen, eigener Bestand neben voll und leer
 *   leergut  = Leergut laut Belegen − beim Zuladen abgeladenes Leergut, mindestens 0
 *
 * „Schon erledigt“ (#544): Stopp beliefert, der Beleg liegt noch auf dem ausgefallenen Gerät. Bis er kommt, zählt wie in der
 * App die Bestellung als geliefert (Leergut wie bestellt, sonst 1:1). belegeFehlen sagt, bei wie vielen Stopps das so ist.
 *
 * Punkte nach ADR 1.1.3.6 für das, was noch voll an Bord ist, aus dem Artikelstamm (wie die Ladeliste, #607).
 * Zubehör, Dienstleistung und Provision (Typ Z, D, V) zählen nicht zum Bestand (#629). Leergut zählt keine Punkte.
 * Defekte zählen wie volle: Eine defekte Flasche kann noch gefüllt sein (#734).
 * Reine Funktion ohne DB.
 */
const { adrAngaben, GRENZE } = require('./fahrerLadeliste');

const KEIN_BESTAND = new Set(['Z', 'D', 'V']);
const OHNE_LEERGUT = new Set([...KEIN_BESTAND, 'S']); // Nutzung (S) hat kein Leergut, wie in der App
const anzahl = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const runde = (n) => Math.round(n * 10) / 10;

/**
 * @param {object} d
 * @param {object[]} d.stopps      [{ status, belege?, nurTausch?, positionen: [{ artikelNr, soll, leergut? }] }]; belege = Zahl der Belege, fehlt = unbekannt
 * @param {object[]} d.zugeladen   Summe je Artikel aus zuladungenAnsicht: [{ artikelNr, bezeichnung, zugeladen, leergutAb }]
 * @param {object[]} d.geliefert   Summe je Artikel aus den Belegen: [{ artikelNr, bezeichnung, geliefert, leergut }]
 * @param {object[]} d.getauscht   Summe je Artikel aus tauscheAnsicht: [{ artikelNr, bezeichnung, voll, defekt }]
 * @param {object} d.artikel       { [artikelNr]: Zeile aus gas_artikel }
 */
function rechneBestand({ stopps = [], zugeladen = [], geliefert = [], getauscht = [], artikel = {} }, grenze = GRENZE) {
  const zeilen = new Map();
  const zeile = (artikelNr, bezeichnung) => {
    const k = artikelNr ?? `ohne:${bezeichnung}`;
    if (!zeilen.has(k)) {
      const a = artikelNr == null ? null : artikel[artikelNr];
      zeilen.set(k, { artikelNr: artikelNr ?? null, bezeichnung: a?.bezeichnung || bezeichnung || artikelNr || 'ohne Artikel', gasart: a?.gasart || null,
        keinBestand: KEIN_BESTAND.has(a?.typ), soll: 0, zugeladen: 0, geladen: 0, geliefert: 0, getauscht: 0, voll: 0, defekt: 0, leergutAuf: 0, abgeladen: 0, leergut: 0, punkte: null });
    }
    return zeilen.get(k);
  };

  for (const s of stopps) {
    if (s.status === 'storniert') continue;
    for (const p of s.positionen || []) {
      const n = anzahl(p.soll);
      if (n > 0) zeile(p.artikelNr).soll += n;
    }
  }
  for (const z of zugeladen) {
    const x = zeile(z.artikelNr, z.bezeichnung);
    x.zugeladen += anzahl(z.zugeladen);
    x.abgeladen += anzahl(z.leergutAb);
  }
  for (const g of geliefert) {
    const x = zeile(g.artikelNr, g.bezeichnung);
    x.geliefert += anzahl(g.geliefert);
    x.leergutAuf += anzahl(g.leergut);
  }

  for (const g of getauscht) {
    const x = zeile(g.artikelNr, g.bezeichnung);
    x.getauscht += anzahl(g.voll);
    x.defekt += anzahl(g.defekt);
  }

  let belegeFehlen = 0;
  for (const s of stopps) {
    if (s.status !== 'beliefert' || s.belege == null || Number(s.belege) > 0 || s.nurTausch) continue;
    belegeFehlen++;
    for (const p of s.positionen || []) {
      const soll = anzahl(p.soll), leer = OHNE_LEERGUT.has(artikel[p.artikelNr]?.typ) ? 0 : p.leergut == null ? soll : anzahl(p.leergut);
      if (!soll && !leer) continue;
      const x = zeile(p.artikelNr);
      x.geliefert += soll;
      x.leergutAuf += leer;
    }
  }

  const unvollstaendig = [];
  let punkte = 0;
  const liste = [...zeilen.values()].filter((x) => !x.keinBestand).map(({ keinBestand, ...x }) => {
    x.geladen = x.soll + x.zugeladen;
    x.voll = Math.max(0, x.geladen - x.geliefert - x.getauscht);
    x.leergut = Math.max(0, x.leergutAuf - x.abgeladen);
    const adr = adrAngaben(x.artikelNr == null ? null : artikel[x.artikelNr]);
    if (adr) { x.punkte = runde((x.voll + x.defekt) * adr.menge * adr.faktor); punkte += x.punkte; }
    else if (x.voll + x.defekt > 0) unvollstaendig.push(x.artikelNr ?? x.bezeichnung);
    return x;
  }).sort((a, b) => b.voll - a.voll || b.leergut - a.leergut || String(a.artikelNr).localeCompare(String(b.artikelNr)));

  const summe = (feld) => liste.reduce((n, x) => n + x[feld], 0);
  return {
    grenze, punkte: runde(punkte), ueber: punkte > grenze, unvollstaendig: unvollstaendig.sort(),
    zeilen: liste, belegeFehlen,
    geladenGesamt: summe('geladen'), zugeladenGesamt: summe('zugeladen'), geliefertGesamt: summe('geliefert'),
    getauschtGesamt: summe('getauscht'), vollGesamt: summe('voll'), defektGesamt: summe('defekt'), leergutGesamt: summe('leergut'), abgeladenGesamt: summe('abgeladen'),
    // Mehr geliefert als geladen: Ware, die weder auf der Ladeliste stand noch als Zuladung gemeldet wurde
    mehrGeliefert: liste.filter((x) => x.geliefert + x.getauscht > x.geladen).map((x) => ({ artikelNr: x.artikelNr, bezeichnung: x.bezeichnung, anzahl: x.geliefert + x.getauscht - x.geladen })),
  };
}

module.exports = { rechneBestand };
