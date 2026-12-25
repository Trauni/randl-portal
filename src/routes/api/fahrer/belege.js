/**
 * Belege und Vorgänge der Fahrer-App im Büro (#516, Grundlage für #519 Belegarchiv). Session + requireArea('fahrer.geraete').
 *
 *   GET /api/fahrer-belege?von&bis&geraet&art&storniert&lager&q   Liste (Tage im Format YYYY-MM-DD, bis einschließlich)
 *   GET /api/fahrer-belege/geraete                                 Geräte für den Filter
 *   GET /api/fahrer-belege/vorgaenge?von&bis&geraet&typ&status     Protokoll aller Ereignisse der Geräte
 *   GET /api/fahrer-belege/zu?kunde=1,2&bestellung=uuid,uuid&tour=7   Belege zu Kunden/Bestellungen/Touren, ohne Zeitraum
 *   GET /api/fahrer-belege/pdf?…                                   PDF der gefilterten Liste
 *   GET /api/fahrer-belege/:nummer                                 Beleg mit Positionen, Unterschrift und Verlauf
 *   GET /api/fahrer-belege/:nummer/pdf                             Beleg als PDF
 *   GET /api/fahrer-belege/:nummer/lexware                         Abgleich, geplante Lexware-Zeilen, Sperren, Status (#644)
 *   POST /api/fahrer-belege/:nummer/lexware  { barzahlerBestaetigt? }  Lieferschein-Entwurf in Lexware anlegen, danach Shop-Bestellung fertig.
 *        Bei Barzahlern nur mit barzahlerBestaetigt 'ja', bei unklarem Kennzeichen 'unbekannt' (#735), sonst 409 barzahler_bestaetigen
 *   POST /api/fahrer-belege/:nummer/korrektur  { grund, positionen: [{ id, geliefert, leergut }] }  Büro-Korrektur (#669)
 *   POST /api/fahrer-belege/:nummer/storno     { grund }                                         Storno im Büro (#669)
 *   Beides nur für Lieferscheine, die nicht storniert und nicht in Lexware sind.
 *   Ausnahme: Barverkauf vom PC (#724) und Quittung von der Tour (#737) kann das Büro am selben Tag stornieren, nicht korrigieren.
 *   Barverkäufe vom Lager-Tablet nur dort. Belege am PC erfassen: pc-belege.js.
 */
const express = require('express');
const { FahrerFehler } = require('../../../services/fahrerKrypto');
const { sicher } = require('./index');
const { belegePdf, summen, artName } = require('../../../services/fahrerBelegPdf');
const korrektur = require('../../../services/fahrerBelegKorrektur');

const TAG = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TAGE = 93;

/**
 * @param {object} deps
 * @param {object} deps.store   services/fahrerBelege.js
 * @param {() => Promise<object[]>} [deps.holeKundenstamm]  Namen für Kundennummern ohne Stopp (Lager)
 * @param {() => Promise<Map<string, boolean>>} [deps.holeBarzahler]  Barzahler je Kundennummer (#735), leer = nicht feststellbar
 * @param {object} [deps.lieferschein]  services/fahrerLieferschein.js erstelleLieferscheinDienst(...) (#644)
 * @param {() => number} [deps.uhr]
 */
function erstelleBelegeRouter({ store, holeKundenstamm = async () => [], holeBarzahler = async () => new Map(), lieferschein = null, uhr = Date.now }) {
  const router = express.Router();

  function zeitraum(q) {
    const heute = store.berlinTag(uhr());
    const von = TAG.test(q.von || '') ? q.von : heute;
    const bis = TAG.test(q.bis || '') ? q.bis : von;
    if (bis < von) throw new FahrerFehler(400, 'zeitraum_ungueltig', '„bis“ liegt vor „von“');
    const anfang = store.berlinTagesbeginn(von), ende = store.berlinTagesbeginn(store.naechsterTag(bis));
    if ((ende - anfang) / 864e5 > MAX_TAGE) throw new FahrerFehler(400, 'zeitraum_zu_lang', `Höchstens ${MAX_TAGE} Tage auf einmal`);
    return { von: anfang, bis: ende, vonTag: von, bisTag: bis };
  }

  async function namen(zeilen) {
    if (!zeilen.some((b) => b.kunde_nr && !b.kunde_name)) return new Map();
    try { return new Map((await holeKundenstamm()).map((k) => [String(k.id), k.name])); } catch { return new Map(); }
  }

  // #735: Barzahler laut Kundenstamm, wie er heute ist; null = unbekannt oder Beleg ohne Kunde
  const barKarte = async (zeilen) => (zeilen.some((b) => b.kunde_nr) ? holeBarzahler() : new Map());

  const ansicht = (b, n, bar) => ({
    nummer: b.ls_nummer, belegart: b.belegart, erstelltAm: b.erstellt_am, eingegangenAm: b.eingegangen_am,
    geraet: b.geraet_kennung, geraetRolle: b.geraet_rolle, fahrer: b.fahrer_name || null, verkaeufer: b.verkaeufer || null,
    tour: b.tour_id ? { id: b.tour_id, name: b.tour_name } : null,
    bestellung: b.bestell_id || b.auftrag_ref ? { id: b.bestell_id || null, ref: b.auftrag_ref || null } : null,
    ohneBestellung: Boolean(b.manuell), // #646: vom Fahrer unterwegs angelegt, Kunde aus der Kundensuche der App
    // #574: Ware abgestellt, der Fahrer hat selbst unterschrieben; abstellort wie in der App erfasst
    lagerort: b.lager_ort_id ? b.lager_ort_name || `Lagerort ${b.lager_ort_id}` : null, // #724: nur Belege vom PC
    abgestellt: b.art === 'abgestellt', abstellort: b.art === 'abgestellt' ? b.abstellort || null : null,
    kundeNr: b.kunde_nr || null, barzahler: b.kunde_nr ? bar.get(String(b.kunde_nr)) ?? null : null, kundeAdresse: b.kunde_adresse || null,
    kunde: b.kunde_name || (b.kunde_nr ? n.get(String(b.kunde_nr)) || null : null), unterzeichner: b.unterzeichner || null,
    zahlart: b.zahlart || null, nettoCent: b.summe_netto_cent ?? null, bruttoCent: b.summe_brutto_cent ?? null,
    markierung: b.markierung || null, storniertAm: b.storniert_am || null, stornoGrund: b.storno_grund || null, stornoVerkaeufer: b.storno_verkaeufer || null,
    stornoVon: b.storno_von || null, // #669: im Büro storniert (Portal-Login)
    korrigiert: b.korrigiert_am ? { am: b.korrigiert_am, von: b.korrigiert_von || null, grund: b.korrektur_grund || null } : null,
    // #644/#519: an Lexware übergeben (Lieferschein-Entwurf), Fehler der letzten Übergabe, Shop-Bestellung fertig
    lexware: b.lexware_id || b.lexware_fehler ? {
      id: b.lexware_id || null, am: b.lexware_am || null, von: b.lexware_von || null,
      fehler: b.lexware_id ? null : b.lexware_fehler || null, fehlerAm: b.lexware_id ? null : b.lexware_fehler_am || null,
      bestellungFertigAm: b.bestellung_fertig_am || null, bestellungFehler: b.bestellung_fehler || null,
    } : null,
    tourAbgeschlossen: b.tour_id ? Boolean(b.buero_check_am) || b.tour_status === 'storniert' : null,
    positionen: b.positionen != null && typeof b.positionen === 'number' ? b.positionen : undefined,
    menge: b.menge != null ? Number(b.menge) : undefined, leergut: b.leergut != null ? Number(b.leergut) : undefined,
  });

  const filter = (q) => ({
    geraetId: q.geraet ? Number(q.geraet) || null : null, belegart: q.art, storniert: q.storniert,
    nurLager: q.lager === '1', suche: q.q ? String(q.q).slice(0, 60) : null,
  });

  router.get('/', sicher(async (req, res) => {
    const z = zeitraum(req.query);
    const rows = await store.liste({ ...z, ...filter(req.query) });
    const [n, bar] = await Promise.all([namen(rows), barKarte(rows)]);
    res.json({ von: z.vonTag, bis: z.bisTag, belege: rows.map((b) => ansicht(b, n, bar)) });
  }));

  const liste = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 200);

  router.get('/zu', sicher(async (req, res) => {
    const kundenNr = liste(req.query.kunde), bestellIds = liste(req.query.bestellung), tourIds = liste(req.query.tour);
    if (!kundenNr.length && !bestellIds.length && !tourIds.length) throw new FahrerFehler(400, 'filter_fehlt', 'Kunde, Bestellung oder Tour angeben');
    const rows = await store.zuordnung({ kundenNr, bestellIds, tourIds });
    const [n, bar] = await Promise.all([namen(rows), barKarte(rows)]);
    res.json({ belege: rows.map((b) => ansicht(b, n, bar)) });
  }));

  router.get('/geraete', sicher(async (req, res) => res.json(await store.geraete())));

  router.get('/vorgaenge', sicher(async (req, res) => {
    const z = zeitraum(req.query);
    const rows = await store.vorgaenge({ ...z, geraetId: req.query.geraet ? Number(req.query.geraet) : null, typ: req.query.typ || null, status: req.query.status || null });
    res.json({
      von: z.vonTag, bis: z.bisTag,
      vorgaenge: rows.map((v) => ({
        id: v.id, typ: v.typ, lfd: v.lfd, geraetZeit: v.geraet_zeit, eingegangenAm: v.eingegangen_am, status: v.status,
        fehlerCode: v.fehler_code || null, fehlerText: v.fehler_text || null, markierung: v.markierung || null,
        tourId: v.tour_id || null, stoppId: v.stopp_id || null, geraet: v.geraet_kennung, fahrer: v.fahrer_name || null,
        nummer: v.ls_nummer && v.ls_nummer !== 'null' ? v.ls_nummer : null, verkaeufer: v.verkaeufer && v.verkaeufer !== 'null' ? v.verkaeufer : null,
      })),
    });
  }));

  async function pdfSenden(res, { belege, titel, untertitel, tagesliste, datei }) {
    const pdf = await belegePdf({ titel, untertitel, belege, tagesliste, erstellt: new Date(uhr()) });
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="${datei}"`);
    res.send(Buffer.from(pdf));
  }

  router.get('/pdf', sicher(async (req, res) => {
    const z = zeitraum(req.query);
    const rows = await store.liste({ ...z, ...filter(req.query) });
    const pos = await store.positionenZu(rows.map((b) => b.ls_nummer));
    const n = await namen(rows);
    const belege = rows.map((b) => ({ ...b, kundeName: b.kunde_name || n.get(String(b.kunde_nr)) || null, positionen: pos.filter((p) => p.ls_nummer === b.ls_nummer) }));
    const zeit = z.vonTag === z.bisTag ? z.vonTag.split('-').reverse().join('.') : `${z.vonTag.split('-').reverse().join('.')} bis ${z.bisTag.split('-').reverse().join('.')}`;
    await pdfSenden(res, { belege, titel: `Belege ${zeit}`, untertitel: 'Fahrer-App: Touren und Lager', tagesliste: true, datei: `Belege-${z.vonTag}_${z.bisTag}.pdf` });
  }));

  router.get('/:nummer', sicher(async (req, res) => {
    const b = await store.detail(String(req.params.nummer));
    if (!b) throw new FahrerFehler(404, 'nicht_gefunden', 'Beleg nicht gefunden');
    const [n, bar] = await Promise.all([namen([b]), barKarte([b])]);
    const s = b.belegart === 'BV' ? summen(b.positionen) : null;
    res.json({
      ...ansicht(b, n, bar),
      unterschriftPng: b.unterschrift_png || null,
      summen: s,
      positionen: b.positionen.map((p) => ({
        id: p.id, artikelNr: p.artikel_nr, bezeichnung: p.bezeichnung, soll: p.soll == null ? null : Number(p.soll), geliefert: Number(p.geliefert),
        leergut: Number(p.leergut), preisNettoCent: p.preis_netto_cent ?? null, mwstSatz: p.mwst_satz == null ? null : Number(p.mwst_satz),
        // #669: Büro-Korrektur; geliefert/leergut oben bleiben der unterschriebene Stand
        geliefertKorr: p.geliefert_korr == null ? null : Number(p.geliefert_korr), leergutKorr: p.leergut_korr == null ? null : Number(p.leergut_korr),
      })),
      korrekturen: (b.korrekturen || []).map((k) => ({
        id: k.id, art: k.art, am: k.am, von: k.von || null, grund: k.grund, aenderungen: leseJson(k.aenderungen) || [],
      })),
      aenderbar: { moeglich: !korrektur.sperrgrund(b, uhr()), grund: korrektur.sperrgrund(b, uhr()) },
      stornierbar: { moeglich: !korrektur.stornoSperrgrund(b, uhr()), grund: korrektur.stornoSperrgrund(b, uhr()) },
      verlauf: b.ereignisse.map((v) => ({
        id: v.id, typ: v.typ, lfd: v.lfd, geraetZeit: v.geraet_zeit, eingegangenAm: v.eingegangen_am, status: v.status,
        fehlerCode: v.fehler_code || null, fehlerText: v.fehler_text || null, markierung: v.markierung || null, geraet: v.geraet_kennung,
      })),
    });
  }));

  router.get('/:nummer/pdf', sicher(async (req, res) => {
    const b = await store.detail(String(req.params.nummer));
    if (!b) throw new FahrerFehler(404, 'nicht_gefunden', 'Beleg nicht gefunden');
    const n = await namen([b]);
    await pdfSenden(res, {
      belege: [{ ...b, kundeName: b.kunde_name || n.get(String(b.kunde_nr)) || null }],
      titel: `${artName(b)} ${b.ls_nummer}`, tagesliste: false, datei: `${b.ls_nummer}.pdf`,
    });
  }));

  // ── Lieferschein in Lexware (#644, #611) ──
  const nurMitDienst = () => { if (!lieferschein) throw new FahrerFehler(503, 'nicht_eingerichtet', 'Lexware-Lieferschein ist nicht eingerichtet'); };

  router.get('/:nummer/lexware', sicher(async (req, res) => {
    nurMitDienst();
    const v = await lieferschein.vorbereiten(String(req.params.nummer));
    if (!v) throw new FahrerFehler(404, 'nicht_gefunden', 'Beleg nicht gefunden');
    res.json({
      moeglich: v.moeglich, status: v.status, abgleich: v.abgleich || [], zeilen: v.zeilen || [], sperren: v.sperren || [], hinweise: v.hinweise || [],
      barzahler: v.barzahler ?? null, kunde: v.kunde || null, bestellung: v.bestellung ? { id: v.bestellung.id, done: Boolean(v.bestellung.done), kundenBestellnr: v.bestellung.kunden_bestellnr || null } : null,
      kannErstellen: Boolean(v.moeglich && !v.status.lexwareId && !(v.sperren || []).length),
    });
  }));

  router.post('/:nummer/lexware', sicher(async (req, res) => {
    nurMitDienst();
    const u = req.session?.user;
    const von = String(u?.fullName || u?.username || '').slice(0, 120) || null;
    try {
      const r = await lieferschein.uebergeben(String(req.params.nummer), von, { bestaetigt: req.body?.barzahlerBestaetigt });
      console.log(`[Lieferschein] ${req.params.nummer} → Lexware ${r.lexwareId} (${von || '?'}), Bestellung: ${r.bestellung}`);
      res.status(201).json(r);
    } catch (err) {
      if (err.status && err.code) throw new FahrerFehler(err.status, err.code, err.message);
      throw err;
    }
  }));

  // ── Büro-Korrektur und Storno (#669) ──
  const wer = (req) => String(req.session?.user?.fullName || req.session?.user?.username || '').slice(0, 120) || null;

  router.post('/:nummer/korrektur', sicher(async (req, res) => {
    const nummer = String(req.params.nummer);
    const b = await store.belegFuerKorrektur(nummer);
    if (!b) throw new FahrerFehler(404, 'nicht_gefunden', 'Beleg nicht gefunden');
    const jetzt = new Date(uhr());
    korrektur.pruefeBearbeitbar(b, jetzt.getTime());
    const grund = korrektur.grund(req.body?.grund);
    const plan = korrektur.plane(b.positionen, req.body?.positionen);
    const von = wer(req);
    if (!(await store.korrekturSpeichern(nummer, { ...plan, am: jetzt, von, grund }))) {
      throw new FahrerFehler(409, 'nicht_aenderbar', 'Der Beleg hat sich inzwischen geändert (storniert oder an Lexware übergeben)');
    }
    console.log(`[Beleg] ${nummer} im Büro korrigiert (${von || '?'}): ${plan.aenderungen.map(korrektur.aenderungText).join('; ')}`);
    res.json({ ok: true, aenderungen: plan.aenderungen });
  }));

  router.post('/:nummer/storno', sicher(async (req, res) => {
    const nummer = String(req.params.nummer);
    const b = await store.belegFuerKorrektur(nummer);
    if (!b) throw new FahrerFehler(404, 'nicht_gefunden', 'Beleg nicht gefunden');
    const jetzt = new Date(uhr());
    korrektur.pruefeStornierbar(b, jetzt.getTime());
    const grund = korrektur.grund(req.body?.grund);
    const von = wer(req);
    if (!(await store.stornoSpeichern(nummer, { am: jetzt, von, grund }))) {
      throw new FahrerFehler(409, 'nicht_aenderbar', 'Der Beleg hat sich inzwischen geändert (storniert oder an Lexware übergeben)');
    }
    console.log(`[Beleg] ${nummer} im Büro storniert (${von || '?'}): ${grund}`);
    res.json({ ok: true });
  }));

  return router;
}

function leseJson(t) {
  if (t == null) return null;
  if (typeof t === 'object') return t;
  try { return JSON.parse(t); } catch { return null; }
}

module.exports = { erstelleBelegeRouter };
