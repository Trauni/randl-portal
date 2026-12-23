/**
 * Warenwirtschaft (#682, PR 5): Minderbestand prüfen und melden, Schwellen pflegen, Übersicht „Zu erledigen“, Pflegeliste.
 * Regeln in utils/wawiWarnRegeln.js.
 *
 * Geprüft wird nach jedem Abgleichlauf, nach jedem Reservierungslauf und nach jeder Buchung oder Reservierung von Hand
 * (pruefeBald). Die Warnzeilen werden immer gepflegt (für die Übersicht); Mitteilungen gehen nur mit Schalter warnen
 * raus und nur für Unterschreitungen, die nach dem Einschalten neu entstehen. Wirft nie in den Aufrufer.
 */
const { getPool } = require('../db');
const lager = require('./wawiLager');
const W = require('../utils/wawiWarnRegeln');
const { fuehrtBestand, hatBestand, WawiFehler } = require('../utils/wawiRegeln');

const SAMMEL_AB = 4;   // ab so vielen neuen Unterschreitungen in einem Durchgang: eine Sammel-Mitteilung je Bereich

let laeuft = false;
let nochmal = false;

async function grunddaten(conn) {
  const [artikel] = await conn.query('SELECT id, artikel_nr, bezeichnung, typ, gasart, gruppe_id, aktiv, bestand_fuehren, leergewicht_kg, lieferant_id FROM gas_artikel');
  const [gruppen] = await conn.query('SELECT id, parent_id, name, sortierung, aktiv FROM artikel_gruppe ORDER BY sortierung, name');
  const [einzel] = await conn.query('SELECT artikel_id, lager_ort_id, mindest, melde FROM lager_schwelle');
  const [gruppe] = await conn.query('SELECT gruppe_id, lager_ort_id, mindest, melde FROM lager_schwelle_gruppe');
  const orte = await lager.orte(conn);
  return {
    artikel, orte, gruppenListe: gruppen,
    schwellen: {
      einzel: new Map(einzel.map((r) => [`${r.artikel_id}|${r.lager_ort_id}`, r])),
      gruppe: new Map(gruppe.map((r) => [`${r.gruppe_id}|${r.lager_ort_id}`, r])),
      gruppen: new Map(gruppen.map((g) => [Number(g.id), g])),
    },
  };
}

async function bestandUndReserviert(conn) {
  const [b] = await conn.query(
    `SELECT lager_ort_id, artikel_id,
            SUM(CASE WHEN zustand = 'voll' THEN menge ELSE 0 END) AS voll,
            SUM(CASE WHEN zustand = 'leer' THEN menge ELSE 0 END) AS leer,
            SUM(CASE WHEN zustand = 'stueck' THEN menge ELSE 0 END) AS stueck
       FROM lager_bewegung GROUP BY lager_ort_id, artikel_id`);
  const [r] = await conn.query("SELECT lager_ort_id, artikel_id, SUM(menge) AS menge FROM lager_reservierung WHERE status = 'offen' GROUP BY lager_ort_id, artikel_id");
  return {
    bestand: new Map(b.map((x) => [`${x.lager_ort_id}|${x.artikel_id}`, { voll: Number(x.voll), leer: Number(x.leer), stueck: Number(x.stueck) }])),
    reserviert: new Map(r.map((x) => [`${x.lager_ort_id}|${x.artikel_id}`, Number(x.menge)])),
  };
}

/** Stand aller Artikel und Orte mit Schwelle. */
async function stand(conn = getPool()) {
  const g = await grunddaten(conn);
  const br = await bestandUndReserviert(conn);
  return { ...g, ...br, stand: W.standMitSchwelle({ artikel: g.artikel, orte: g.orte, ...br, schwellen: g.schwellen }) };
}

async function melde(pool, meldungen, daten) {
  const mitteilungen = require('./mitteilungen');
  const artikelNachId = new Map(daten.artikel.map((a) => [a.id, a]));
  const ortName = new Map(daten.orte.map((o) => [o.id, o.name]));
  const jeBereich = new Map();
  for (const s of meldungen) {
    const sparte = W.sparteVon(artikelNachId.get(s.artikelId)?.gruppe_id, daten.schwellen.gruppen);
    const bereich = W.spartenBereich(sparte?.name);
    if (!jeBereich.has(bereich)) jeBereich.set(bereich, []);
    jeBereich.get(bereich).push(s);
  }
  for (const [bereich, liste] of jeBereich) {
    if (liste.length >= SAMMEL_AB) {
      const mindest = liste.filter((s) => s.stufe === 'mindest').length;
      await mitteilungen.notify(pool, {
        art: 'lager_minderbestand', area: bereich, link: '/wawi',
        titel: `${liste.length} Artikel unter Melde- oder Mindestbestand`,
        text: `${mindest} unter Mindestbestand, ${liste.length - mindest} mit Vorwarnung. Details in der Übersicht der Warenwirtschaft.`,
      });
    } else {
      for (const s of liste) {
        const { titel, text } = W.warnText(s, artikelNachId.get(s.artikelId)?.bezeichnung, ortName.get(s.ortId));
        await mitteilungen.notify(pool, { art: 'lager_minderbestand', area: bereich, titel, text, link: `/wawi/bestand?ort=${s.ortId}` });
      }
    }
  }
}

/** Ein Durchgang: Warnzeilen pflegen, neue Unterschreitungen melden (nur mit Schalter warnen). */
async function pruefe({ pool = getPool(), jetzt = new Date() } = {}) {
  const schalter = await lager.schalter(pool);
  if (!schalter.aktiv) return { aus: true };
  const conn = await pool.getConnection();
  let plan; let daten; const melden = schalter.werte.warnen === '1';
  try {
    daten = await stand(conn);
    const [offene] = await conn.query('SELECT id, artikel_id, lager_ort_id, stufe FROM lager_warnung WHERE erledigt_am IS NULL');
    plan = W.warnPlan(daten.stand, offene);
    if (plan.neu.length || plan.hoch.length || plan.runter.length || plan.erledigt.length) {
      await conn.beginTransaction();
      try {
        for (const s of plan.neu) {
          await conn.query('INSERT INTO lager_warnung (artikel_id, lager_ort_id, stufe, verfuegbar, seit, gemeldet_am) VALUES (?, ?, ?, ?, ?, ?)',
            [s.artikelId, s.ortId, s.stufe, s.verfuegbar, jetzt, melden ? jetzt : null]);
        }
        for (const { id, stand: s } of plan.hoch) {
          await conn.query('UPDATE lager_warnung SET stufe = ?, verfuegbar = ?, gemeldet_am = ? WHERE id = ?', [s.stufe, s.verfuegbar, melden ? jetzt : null, id]);
        }
        for (const { id, stand: s } of plan.runter) {
          await conn.query('UPDATE lager_warnung SET stufe = ?, verfuegbar = ? WHERE id = ?', [s.stufe, s.verfuegbar, id]);
        }
        if (plan.erledigt.length) await conn.query('UPDATE lager_warnung SET erledigt_am = ? WHERE id IN (?) AND erledigt_am IS NULL', [jetzt, plan.erledigt]);
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    }
  } finally {
    conn.release();
  }
  const meldungen = [...plan.neu, ...plan.hoch.map((h) => h.stand)];
  if (melden && meldungen.length) await melde(pool, meldungen, daten).catch((e) => console.error('[WaWi-Warnung] Mitteilung:', e.message));
  return { neu: plan.neu.length, hoch: plan.hoch.length, runter: plan.runter.length, erledigt: plan.erledigt.length, gemeldet: melden ? meldungen.length : 0 };
}

/** Prüfung anstoßen, ohne zu warten; läuft schon eine, folgt genau eine weitere. Wirft nie. */
function pruefeBald(opts) {
  if (lager.ausGeschaltet()) return Promise.resolve(null);
  if (laeuft) { nochmal = true; return Promise.resolve(null); }
  laeuft = true;
  return (async () => {
    let r = null;
    try {
      do {
        nochmal = false;
        r = await pruefe(opts);
        if (r && (r.neu || r.hoch)) console.log('[WaWi-Warnung]', JSON.stringify(r));
      } while (nochmal);
    } catch (err) {
      console.error('[WaWi-Warnung] Prüfung fehlgeschlagen:', err.message);
    } finally {
      laeuft = false;
    }
    return r;
  })();
}

// ---------- Schwellen ----------

/** Für die Einstellungen: Gruppen, Artikel mit Bestand, gespeicherte Werte eines Orts. */
async function schwellen(ortId) {
  const pool = getPool();
  const g = await grunddaten(pool);
  const id = Number(ortId);
  const ort = g.orte.find((o) => o.id === id);
  if (!ort) throw new WawiFehler('Lagerort nicht gefunden');
  const artikel = g.artikel.filter((a) => a.aktiv && fuehrtBestand(a)).map((a) => {
    const e = g.schwellen.einzel.get(`${a.id}|${id}`);
    const w = W.schwelleFuer(a, id, g.schwellen);
    return {
      id: a.id, artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, gasart: a.gasart, gruppe_id: a.gruppe_id,
      mindest: e?.mindest == null ? null : Number(e.mindest), melde: e?.melde == null ? null : Number(e.melde),
      wirksam: w ? { mindest: w.mindest, melde: w.melde, herkunft: w.herkunft } : null,
    };
  }).sort((a, b) => a.artikel_nr.localeCompare(b.artikel_nr));
  const gruppen = g.gruppenListe.filter((x) => x.aktiv).map((x) => {
    const v = g.schwellen.gruppe.get(`${x.id}|${id}`);
    return { id: x.id, parent_id: x.parent_id, name: x.name, mindest: v?.mindest == null ? null : Number(v.mindest), melde: v?.melde == null ? null : Number(v.melde) };
  });
  return { ort: { id: ort.id, name: ort.name, art: ort.art, gezaehlt_am: ort.gezaehlt_am }, gruppen, artikel };
}

async function setzeSchwelle(eingabe, user) {
  const e = W.pruefeSchwelle(eingabe);
  const pool = getPool();
  const ort = await lager.ortNachId(e.lagerOrtId);
  if (!ort || !hatBestand(ort)) throw new WawiFehler('Schwellen gibt es nur für Lager, Außenlager und Fahrzeuge');
  const von = (user?.fullName || user?.username || '').slice(0, 120) || null;
  const [tabelle, spalte, ref] = e.artikelId != null ? ['lager_schwelle', 'artikel_id', e.artikelId] : ['lager_schwelle_gruppe', 'gruppe_id', e.gruppeId];
  if (e.mindest == null && e.melde == null) {
    await pool.query(`DELETE FROM ${tabelle} WHERE ${spalte} = ? AND lager_ort_id = ?`, [ref, e.lagerOrtId]);
  } else {
    await pool.query(
      `INSERT INTO ${tabelle} (${spalte}, lager_ort_id, mindest, melde, geaendert_von) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE mindest = VALUES(mindest), melde = VALUES(melde), geaendert_von = VALUES(geaendert_von)`,
      [ref, e.lagerOrtId, e.mindest, e.melde, von]);
  }
  pruefeBald();
  return { ok: true };
}

// ---------- Bestandsseite ----------

/** Schwelle und Stufe je Artikel an einem Ort, Zahl offener Warnungen je Ort. */
async function fuerOrt(ortId) {
  const pool = getPool();
  const g = await grunddaten(pool);
  const id = Number(ortId);
  const [warn] = await pool.query('SELECT artikel_id, stufe FROM lager_warnung WHERE erledigt_am IS NULL AND lager_ort_id = ?', [id]);
  const stufen = new Map(warn.map((w) => [Number(w.artikel_id), w.stufe]));
  const m = new Map();
  for (const a of g.artikel) {
    const s = W.schwelleFuer(a, id, g.schwellen);
    if (s || stufen.has(a.id)) m.set(a.id, { mindest: s?.mindest ?? null, melde: s?.melde ?? null, stufe: stufen.get(a.id) || null });
  }
  return m;
}

/** Schwelle eines Artikels an jedem Ort (PR 8, Reiter „Bestand“ im Artikeldetail): Map(ortId → { mindest, melde }). */
async function schwellenFuerArtikel(artikelId) {
  const g = await grunddaten(getPool());
  const a = g.artikel.find((x) => Number(x.id) === Number(artikelId));
  const m = new Map();
  if (!a) return m;
  for (const o of g.orte) {
    const s = W.schwelleFuer(a, o.id, g.schwellen);
    if (s) m.set(Number(o.id), { mindest: s.mindest ?? null, melde: s.melde ?? null });
  }
  return m;
}

async function warnungenJeOrt() {
  const [rows] = await getPool().query('SELECT lager_ort_id, COUNT(*) AS n FROM lager_warnung WHERE erledigt_am IS NULL GROUP BY lager_ort_id');
  return Object.fromEntries(rows.map((r) => [r.lager_ort_id, Number(r.n)]));
}

// ---------- Pflegeliste ----------

async function pflege(liste) {
  const pool = getPool();
  if (liste === 'leergewicht') {
    const [rows] = await pool.query(
      `SELECT artikel_nr, bezeichnung, typ, gasart, fuellgewicht_kg, leergewicht_kg, aktiv FROM gas_artikel
        WHERE aktiv = 1 AND typ IN ('P', 'S') AND leergewicht_kg IS NULL ORDER BY artikel_nr`);
    return rows.filter(W.fehltLeergewicht);
  }
  if (liste === 'lagerort') {
    // führt Bestand, aber nie an einem Lager oder Außenlager gebucht (Fahrzeug und Zähler zählen nicht)
    const [artikel] = await pool.query('SELECT id, artikel_nr, bezeichnung, typ, gasart, aktiv, bestand_fuehren FROM gas_artikel WHERE aktiv = 1 ORDER BY artikel_nr');
    const [mit] = await pool.query(
      `SELECT DISTINCT b.artikel_id FROM lager_bewegung b JOIN lager_ort o ON o.id = b.lager_ort_id WHERE o.art IN ('lager', 'aussenlager')`);
    const da = new Set(mit.map((r) => Number(r.artikel_id)));
    return artikel.filter((a) => fuehrtBestand(a) && !da.has(a.id)).map(({ id, bestand_fuehren, ...a }) => a);
  }
  if (liste === 'bild') {
    // PR 8: aktive Artikel mit Bestandsführung ohne (nicht gelöschtes) Artikelbild
    const [artikel] = await pool.query('SELECT id, artikel_nr, bezeichnung, typ, gasart, aktiv, bestand_fuehren FROM gas_artikel WHERE aktiv = 1 ORDER BY artikel_nr');
    const [mit] = await pool.query('SELECT DISTINCT artikel_id FROM artikel_bild WHERE geloescht_am IS NULL');
    const da = new Set(mit.map((r) => Number(r.artikel_id)));
    return artikel.filter((a) => fuehrtBestand(a) && !da.has(a.id)).map(({ id, bestand_fuehren, ...a }) => a);
  }
  throw new WawiFehler('Unbekannte Liste');
}

// ---------- Übersicht ----------

const tag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Kennzahlen, „Zu erledigen“, Fahrzeuge unterwegs, letzte Buchungen.
 * deps.reservierung: services/wawiReservierung.js (liste, für die Deckung)
 */
async function uebersicht({ jetzt = new Date(), reservierung, darfEinstellungen = false } = {}) {
  const pool = getPool();
  const heute = tag(jetzt);
  const bis7 = tag(new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate() + 7));
  const schalter = await lager.schalter(pool);

  const [[warn]] = await pool.query(
    "SELECT SUM(stufe = 'mindest') AS mindest, SUM(stufe = 'melde') AS melde FROM lager_warnung WHERE erledigt_am IS NULL");
  const [[res7]] = await pool.query(
    "SELECT COALESCE(SUM(menge), 0) AS menge, COUNT(*) AS zeilen FROM lager_reservierung WHERE status = 'offen' AND faellig_am <= ?", [bis7]);
  const [[gebucht]] = await pool.query(
    "SELECT COUNT(*) AS zeilen, SUM(quelle IN ('beleg', 'tour')) AS auto FROM lager_bewegung WHERE gebucht_am >= ?", [`${heute} 00:00:00`]);
  const [[abgleich]] = await pool.query(
    "SELECT SUM(stand = 'uebersprungen') AS uebersprungen, SUM(stand = 'teilweise') AS teilweise, SUM(stand = 'fehler') AS fehler FROM lager_abgleich");
  const orte = await lager.orte(pool);
  const ungezaehlt = orte.filter((o) => o.aktiv && hatBestand(o) && !o.gezaehlt_am);
  const faellig = require('../utils/wawiInventurRegeln').ueberfaellig(orte); // PR 7
  const [[ohneGewicht]] = await pool.query("SELECT COUNT(*) AS n FROM gas_artikel WHERE aktiv = 1 AND typ IN ('P', 'S') AND leergewicht_kg IS NULL");
  const ohneLagerort = (await pflege('lagerort')).length;
  const ohneBild = (await pflege('bild')).length;
  const [[ohneCheck]] = schalter.werte.buchen_ab ? await pool.query(
    `SELECT COUNT(*) AS n FROM fahrer_tour WHERE status = 'beendet' AND buero_check_am IS NULL
        AND COALESCE(gestartet_am, datum) >= ? AND datum < ?`, [schalter.werte.buchen_ab, heute]) : [[{ n: 0 }]];
  const nichtGedeckt = reservierung ? (await reservierung.liste({ jetzt })).zahlen.nichtGedeckt : 0;

  const n = (v) => Number(v) || 0;
  const abgleichOffen = n(abgleich.uebersprungen) + n(abgleich.teilweise) + n(abgleich.fehler);
  const zuErledigen = [
    { key: 'mindest', anzahl: n(warn.mindest), text: 'Artikel unter Mindestbestand', link: '/wawi/bestand', ton: 'err' },
    { key: 'melde', anzahl: n(warn.melde), text: 'Artikel mit Vorwarnung', link: '/wawi/bestand', ton: 'warn' },
    { key: 'reservierung', anzahl: nichtGedeckt, text: 'Reservierungen nicht gedeckt', link: '/wawi/reservierungen', ton: 'err' },
    { key: 'abgleich', anzahl: abgleichOffen, text: 'Belege oder Touren nicht (ganz) gebucht', link: darfEinstellungen ? '/einstellungen/abgleich' : null, ton: 'warn' },
    { key: 'buero_check', anzahl: n(ohneCheck.n), text: 'beendete Touren ohne Büro-Check (Rückladung fehlt)', link: '/gashandel/disposition', ton: 'warn' },
    { key: 'inventur', anzahl: ungezaehlt.length, text: `Lagerorte ohne Anfangsinventur${ungezaehlt.length ? `: ${ungezaehlt.slice(0, 4).map((o) => o.name).join(', ')}${ungezaehlt.length > 4 ? ' …' : ''}` : ''}`, link: '/wawi/inventur', ton: 'warn' },
    { key: 'inventur_faellig', anzahl: faellig.length, text: `Inventur überfällig${faellig.length ? `: ${faellig.slice(0, 4).map((o) => `${o.name} (vor ${o.seitTagen} Tagen)`).join(', ')}${faellig.length > 4 ? ' …' : ''}` : ''}`, link: faellig.length === 1 ? `/wawi/inventur?ort=${faellig[0].id}` : '/wawi/inventur', ton: 'warn' },
    { key: 'leergewicht', anzahl: n(ohneGewicht.n), text: 'Flaschen ohne Leergewicht', link: '/wawi/pflege?liste=leergewicht', ton: 'mute' },
    { key: 'lagerort', anzahl: ohneLagerort, text: 'Artikel mit Bestandsführung, aber an keinem Lager gebucht', link: '/wawi/pflege?liste=lagerort', ton: 'mute' },
    { key: 'bild', anzahl: ohneBild, text: 'Artikel mit Bestandsführung ohne Bild', link: '/wawi/pflege?liste=bild', ton: 'mute' },
  ].filter((z) => z.anzahl > 0);

  // Fahrzeuge: voll, Leergut und Defekte
  const fahrzeuge = orte.filter((o) => o.aktiv && o.art === 'fahrzeug');
  const [fz] = fahrzeuge.length ? await pool.query(
    `SELECT lager_ort_id, SUM(CASE WHEN zustand = 'voll' THEN menge ELSE 0 END) AS voll, SUM(CASE WHEN zustand = 'leer' THEN menge ELSE 0 END) AS leer,
            SUM(CASE WHEN zustand = 'defekt' THEN menge ELSE 0 END) AS defekt
       FROM lager_bewegung WHERE lager_ort_id IN (?) GROUP BY lager_ort_id`, [fahrzeuge.map((o) => o.id)]) : [[]];
  const fzMap = new Map(fz.map((r) => [r.lager_ort_id, r]));
  const unterwegs = fahrzeuge.map((o) => ({ id: o.id, name: o.name, fahrzeug: o.fahrzeug, gezaehlt: !!o.gezaehlt_am, voll: n(fzMap.get(o.id)?.voll), leer: n(fzMap.get(o.id)?.leer), defekt: n(fzMap.get(o.id)?.defekt) }));

  return {
    kennzahlen: {
      unterMindest: n(warn.mindest), amMelde: n(warn.melde),
      reserviert7: { menge: n(res7.menge), zeilen: n(res7.zeilen) },
      heuteGebucht: { zeilen: n(gebucht.zeilen), automatisch: n(gebucht.auto) },
    },
    zuErledigen, unterwegs,
    letzte: (await lager.journal({ limit: 6 })).zeilen || [],
    schalter: { buchen_auto: schalter.werte.buchen_auto === '1', reservieren_auto: schalter.werte.reservieren_auto === '1', warnen: schalter.werte.warnen === '1' },
  };
}

module.exports = { pruefe, pruefeBald, stand, schwellen, setzeSchwelle, fuerOrt, schwellenFuerArtikel, warnungenJeOrt, pflege, uebersicht };
