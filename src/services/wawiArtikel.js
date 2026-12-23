/**
 * Warenwirtschaft (#682, PR 8): was zum einzelnen Artikel und zum Kunden gehört.
 *   ekPreise / legeEkPreisAn   eigener Einkaufspreis je Artikel (artikel_ek_preis), nur neue Stände, nie überschreiben
 *   bestand                    Bestand je Lagerort (auch Zähler), offene Reservierungen („Reserviert für“), Schwellen
 *   flaschenkonto / setzeAnfang Pfandflaschen beim Kunden: Anfangsstand von Hand plus Buchungen am Zähler „Beim Kunden“
 */
const { getPool } = require('../db');
const { WawiFehler } = require('../utils/wawiRegeln');
const A = require('../utils/wawiArtikelRegeln');
const lager = require('./wawiLager');
const warnung = require('./wawiWarnung');

async function artikelNachNr(nr) {
  const [[a]] = await getPool().query('SELECT id, artikel_nr, bezeichnung, typ, kg_fuellung, fuellgewicht_kg, fuellmenge, fuellmenge_einheit, pfand_artikel_nr FROM gas_artikel WHERE artikel_nr = ?', [String(nr || '').trim()]);
  if (!a) throw new WawiFehler(`Artikel ${nr} nicht im Stamm`);
  return a;
}

const name = (user) => (user?.fullName || user?.username || '').slice(0, 255) || null;
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- Eigener Einkaufspreis ----------

async function ekPreise(nr) {
  const a = await artikelNachNr(nr);
  const [rows] = await getPool().query(
    `SELECT id, lieferant, preis_cent, basis, DATE_FORMAT(gueltig_ab,'%Y-%m-%d') AS gueltig_ab, notiz, erfasst_von, erfasst_am
       FROM artikel_ek_preis WHERE artikel_id = ? ORDER BY gueltig_ab DESC, id DESC`, [a.id]);
  const aktuell = A.eigenerPreisAm(rows, heute());
  // Einstand je Gebinde zum heutigen Tag, wenn sich die Basis umrechnen lässt (kg braucht kg_fuellung, Liter die Füllmenge)
  const je = aktuell ? A.basisJeGebinde(a, aktuell.basis) : null;
  return { preise: rows, aktuellId: aktuell?.id ?? null, jeGebindeCent: aktuell && je != null ? Math.round(aktuell.preis_cent * je) : null };
}

async function legeEkPreisAn(nr, eingabe, user) {
  const a = await artikelNachNr(nr);
  const e = A.pruefeEkPreis(eingabe || {});
  if (A.basisJeGebinde(a, e.basis) == null) {
    throw new WawiFehler(e.basis === 'kg' ? 'Preis je kg braucht die Füllung in kg am Artikel' : 'Preis je Liter braucht die Füllmenge in Litern am Artikel');
  }
  const [r] = await getPool().query(
    'INSERT INTO artikel_ek_preis (artikel_id, artikel_nr, lieferant, preis_cent, basis, gueltig_ab, notiz, erfasst_von) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [a.id, a.artikel_nr, e.lieferant, e.preisCent, e.basis, e.gueltigAb, e.notiz, name(user)]);
  return { id: r.insertId };
}

// ---------- Bestand eines Artikels ----------

async function bestand(nr) {
  const a = await artikelNachNr(nr);
  const pool = getPool();
  const [summen] = await pool.query(
    `SELECT lager_ort_id,
            SUM(CASE WHEN zustand = 'voll' THEN menge ELSE 0 END) AS voll,
            SUM(CASE WHEN zustand = 'leer' THEN menge ELSE 0 END) AS leer,
            SUM(CASE WHEN zustand = 'stueck' THEN menge ELSE 0 END) AS stueck,
            SUM(CASE WHEN zustand = 'defekt' THEN menge ELSE 0 END) AS defekt,
            MAX(wirksam_am) AS letzte
       FROM lager_bewegung WHERE artikel_id = ? GROUP BY lager_ort_id`, [a.id]);
  const [res] = await pool.query(
    `SELECT id, lager_ort_id, menge, DATE_FORMAT(faellig_am,'%Y-%m-%d') AS faellig_am, quelle, quelle_ref, kunde_nr, kunde_name, notiz
       FROM lager_reservierung WHERE artikel_id = ? AND status = 'offen' ORDER BY faellig_am, id`, [a.id]);
  const [orte, schwellen] = await Promise.all([lager.orte(), warnung.schwellenFuerArtikel(a.id)]);
  const proOrt = new Map(summen.map((s) => [Number(s.lager_ort_id), s]));
  const reserviert = new Map();
  for (const r of res) reserviert.set(Number(r.lager_ort_id), (reserviert.get(Number(r.lager_ort_id)) || 0) + Number(r.menge));
  const basis = a.typ === 'F' ? 'voll' : a.typ === 'P' ? 'leer' : 'stueck';
  const zeilen = orte
    .filter((o) => proOrt.has(Number(o.id)) || reserviert.has(Number(o.id)) || schwellen.has(Number(o.id)))
    .map((o) => {
      const s = proOrt.get(Number(o.id)) || {};
      const z = { voll: Number(s.voll) || 0, leer: Number(s.leer) || 0, stueck: Number(s.stueck) || 0, defekt: Number(s.defekt) || 0 };
      const r = reserviert.get(Number(o.id)) || 0;
      const sw = schwellen.get(Number(o.id));
      return {
        ort: { id: o.id, name: o.name, art: o.art, aktiv: !!o.aktiv, gezaehlt_am: o.gezaehlt_am },
        ...z, reserviert: r, verfuegbar: o.art === 'zaehler' ? null : Math.round((z[basis] - r) * 100) / 100,
        mindest: sw?.mindest ?? null, melde: sw?.melde ?? null, letzte: s.letzte || null,
      };
    });
  const ortName = new Map(orte.map((o) => [Number(o.id), o.name]));
  return {
    artikel: { id: a.id, artikel_nr: a.artikel_nr, typ: a.typ },
    zeilen,
    reserviertFuer: res.map((r) => ({ ...r, menge: Number(r.menge), ort_name: ortName.get(Number(r.lager_ort_id)) || null })),
  };
}

// ---------- Flaschenkonto ----------

/** kundenNr: Liste der Nummern eines Kunden (Lexware-Nummer zuerst, dazu ggf. die alte Portal-Nummer). */
async function flaschenkonto(kundenNr) {
  const nummern = [...new Set((kundenNr || []).map((n) => String(n || '').trim()).filter(Boolean))].slice(0, 5);
  if (!nummern.length) throw new WawiFehler('Kundennummer fehlt');
  const pool = getPool();
  const [[ort]] = await pool.query("SELECT id, aktiv FROM lager_ort WHERE schluessel = 'beim-kunden'");
  const [tage] = ort ? await pool.query(
    `SELECT artikel_id, MAX(artikel_nr) AS artikel_nr, DATE_FORMAT(wirksam_am,'%Y-%m-%d') AS tag, SUM(menge) AS menge
       FROM lager_bewegung WHERE lager_ort_id = ? AND kunde_nr IN (?) GROUP BY artikel_id, tag`, [ort.id, nummern]) : [[]];
  const [starts] = await pool.query(
    `SELECT s.artikel_id, s.artikel_nr, s.menge, DATE_FORMAT(s.stand_am,'%Y-%m-%d') AS stand_am, s.notiz, s.von_name, s.erfasst_am
       FROM lager_flaschenkonto_start s
       JOIN (SELECT artikel_id, MAX(id) AS id FROM lager_flaschenkonto_start WHERE kunde_nr IN (?) GROUP BY artikel_id) x ON x.id = s.id`, [nummern]);
  const konto = A.flaschenkonto(starts, tage);
  const ids = konto.map((z) => z.artikel_id);
  const [namen] = ids.length ? await pool.query('SELECT id, bezeichnung FROM gas_artikel WHERE id IN (?)', [ids]) : [[]];
  const bez = new Map(namen.map((n) => [Number(n.id), n.bezeichnung]));
  const s = await lager.schalter();
  const startInfo = new Map(starts.map((x) => [Number(x.artikel_id), x]));
  return {
    kundeNr: nummern[0],
    buchenAb: s.werte.buchen_ab || null,
    zaehlerAktiv: !!ort?.aktiv,
    zeilen: konto.map((z) => ({ ...z, bezeichnung: bez.get(z.artikel_id) || '', anfangVon: startInfo.get(z.artikel_id)?.von_name || null, anfangNotiz: startInfo.get(z.artikel_id)?.notiz || null })),
  };
}

/** Anfangsstand setzen: neue Zeile, die jüngste gilt. Nur Pfandartikel (Typ P). */
async function setzeAnfang(eingabe, user) {
  const e = A.pruefeAnfang(eingabe || {});
  const a = await artikelNachNr(e.artikelNr);
  if (a.typ !== 'P') throw new WawiFehler(`${a.artikel_nr} ist kein Pfandartikel; das Flaschenkonto führt Pfandflaschen`);
  const [r] = await getPool().query(
    'INSERT INTO lager_flaschenkonto_start (kunde_nr, artikel_id, artikel_nr, menge, stand_am, notiz, von_name) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [e.kundeNr, a.id, a.artikel_nr, e.menge, e.standAm, e.notiz, name(user)]);
  return { id: r.insertId };
}

/** Pfandartikel zur Auswahl beim Anfangsstand. */
async function pfandartikel() {
  const [rows] = await getPool().query("SELECT artikel_nr, bezeichnung FROM gas_artikel WHERE typ = 'P' AND aktiv = 1 ORDER BY artikel_nr");
  return rows;
}

module.exports = { ekPreise, legeEkPreisAn, bestand, flaschenkonto, setzeAnfang, pfandartikel };
