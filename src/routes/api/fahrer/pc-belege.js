/**
 * Belege am PC (#724): Lieferschein und Barverkauf ohne Tablet. Session + requireArea('fahrer.geraete').
 *
 *   GET  /api/fahrer-pc-belege/formular         Lagerorte mit Vorschlag, Artikel mit Preis, ob Barverkauf am PC erlaubt ist
 *   GET  /api/fahrer-pc-belege/kunden?q=        Kundensuche im Kundenstamm (Nummer, Name, Adresse), mit Barzahler
 *   GET  /api/fahrer-pc-belege/bestellung/:id   Kunde und Mengen einer offenen Bestellung zum Übernehmen
 *   POST /api/fahrer-pc-belege                  { vorgang, art, kundeNr?, bestellId?, lagerOrtId, empfaenger?, positionen: [{ artikelNr, geliefert, leergut }] }
 *
 * Barverkauf nur mit dem Schalter pc_barverkauf (Einstellungen → Lagerverkauf), wegen Kassenrecht (#634) ab Werk aus.
 * Eine Bestellung mit Beleg vom PC gilt in Disposition und Reservierung als ausgeliefert, nach einem Storno wieder als offen.
 */
const express = require('express');
const { FahrerFehler } = require('../../../services/fahrerKrypto');
const { sicher } = require('./index');
const plan = require('../../../services/fahrerPlanung');
const R = require('../../../services/fahrerPcBeleg');

/**
 * @param {object} deps
 * @param {object} deps.store           services/fahrerPcBelegStore.js (artikel, speichere, zuVorgang)
 * @param {object} deps.planung         services/fahrerTourPlanung.js (tourenZuBestellungen, bestellVermerke), nur lesen
 * @param {object} deps.einstellungen   services/fahrerEinstellungen.js (lesen)
 * @param {() => Promise<{ orte: object[], standardLagerId: string }>} deps.holeLager  Lagerorte der Warenwirtschaft, nur lesen
 * @param {() => Promise<object[]>} deps.holeKundenstamm
 * @param {(id: string) => Promise<object|null>} deps.holeBestellung  aus der Shop-API, nur lesen
 * @param {(id: string) => Promise<object|null>} [deps.holeKunde]     Kundenzeile aus der Shop-API, für die Adresse
 * @param {() => number} [deps.uhr]
 */
function erstellePcBelegeRouter({ store, planung, einstellungen, holeLager, holeKundenstamm, holeBestellung, holeKunde = async () => null, uhr = Date.now }) {
  const router = express.Router();
  const barverkaufErlaubt = async () => (await einstellungen.lesen('pc_barverkauf')) === '1';

  async function kundenstamm() {
    try { return await holeKundenstamm(); } catch (err) { throw new FahrerFehler(502, 'shop_nicht_erreichbar', `Kundenstamm nicht erreichbar: ${err.message}`); }
  }

  /** Bestellung laden und prüfen, ob sie noch offen ist: dieselbe Regel wie in der Disposition. */
  async function offeneBestellung(id) {
    if (!R.UUID.test(id)) throw new FahrerFehler(404, 'bestellung_nicht_gefunden', 'Bestellung nicht gefunden');
    let b;
    try { b = await holeBestellung(id); } catch (err) { throw new FahrerFehler(502, 'shop_nicht_erreichbar', `Shop nicht erreichbar: ${err.message}`); }
    if (!b) throw new FahrerFehler(404, 'bestellung_nicht_gefunden', 'Bestellung nicht gefunden');
    const stand = plan.dispoStatus(b, await planung.tourenZuBestellungen(), {
      abMs: plan.abMs(await einstellungen.lesen('bestellungen_ab')), vermerke: await planung.bestellVermerke(),
    });
    if (stand?.status !== 'offen') {
      const warum = !stand ? 'ist storniert' : stand.status === 'tour' ? `steckt in der Tour „${stand.tour.bezeichnung}“`
        : stand.beleg ? `hat schon den Beleg ${stand.beleg}` : stand.status === 'ausgeliefert' ? 'ist als „schon ausgeliefert“ vermerkt' : `ist nicht offen (${stand.grund})`;
      throw new FahrerFehler(409, 'bestellung_nicht_offen', `Die Bestellung ${warum}`);
    }
    let kunde = null;
    if (b.customer_id && !b.delivery_strasse) { try { kunde = await holeKunde(b.customer_id); } catch { /* Adresse bleibt leer */ } }
    return plan.stoppAusBestellung(kunde ? { ...b, kunde } : b);
  }

  const artikelKarte = async (nummern) => new Map((await store.artikel(nummern)).map((a) => [a.artikel_nr, a]));
  const artikelAnsicht = (a) => ({
    artikelNr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, mitLeergut: R.mitLeergut(a),
    preisNettoCent: a.preis_netto_cent ?? null, mwstSatz: a.mwst_satz == null ? null : Number(a.mwst_satz),
  });
  const kundeAnsicht = (k) => ({ kundeNr: k.id, name: k.name, adresse: k.adresse || null, barzahler: k.barzahler ?? null });

  router.get('/formular', sicher(async (req, res) => {
    const lager = await holeLager();
    res.json({
      ...R.ortAuswahl(lager.orte, lager.standardLagerId), barverkauf: await barverkaufErlaubt(),
      artikel: (await store.artikel([])).filter((a) => Number(a.aktiv) && R.waehlbar(a)).map(artikelAnsicht),
    });
  }));

  router.get('/kunden', sicher(async (req, res) => {
    const worte = String(req.query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (worte.join('').length < 2) return res.json([]);
    const treffer = (await kundenstamm()).filter((k) => { const t = `${k.id} ${k.name} ${k.adresse || ''}`.toLowerCase(); return worte.every((w) => t.includes(w)); });
    res.json(treffer.slice(0, 20).map(kundeAnsicht));
  }));

  router.get('/bestellung/:id', sicher(async (req, res) => {
    const s = await offeneBestellung(String(req.params.id));
    const bestellt = R.bestelltJeArtikel(s.positionen);
    const artikel = await artikelKarte([...bestellt.keys()]);
    const stamm = (await kundenstamm().catch(() => [])).find((k) => String(k.id) === String(s.kundeNr));
    res.json({
      id: s.bestellId, hinweis: s.hinweise, kunde: { kundeNr: s.kundeNr, name: s.kundeName, adresse: s.kundeAdresse, barzahler: stamm?.barzahler ?? null },
      positionen: [...bestellt].map(([nr, x]) => {
        const a = artikel.get(nr);
        if (!a) throw new FahrerFehler(422, 'artikel_unbekannt', `Artikel ${nr} aus der Bestellung ist nicht im Artikelstamm`);
        return { ...artikelAnsicht(a), soll: x.soll, geliefert: x.soll, leergut: R.leergutVorschlag(a, x) };
      }),
    });
  }));

  router.post('/', sicher(async (req, res) => {
    const k = R.kopf(req.body);
    const eingabe = R.eingabeText(k);
    // Derselbe Vorgang noch einmal (zweimal geklickt, Antwort verloren): dieselbe Nummer, aber nie still andere Angaben verwerfen
    const schonGespeichert = (alt) => {
      if (alt.eingabe !== eingabe) {
        throw new FahrerFehler(409, 'vorgang_gespeichert', `Der Beleg ist schon als ${alt.nummer} gespeichert, mit den Angaben vom ersten Versuch. Bitte dieses Fenster schließen und dort korrigieren oder stornieren.`);
      }
      return res.json({ nummer: alt.nummer });
    };
    const vorhanden = await store.zuVorgang(k.vorgang);
    if (vorhanden) return schonGespeichert(vorhanden);
    if (k.art === 'BV' && !(await barverkaufErlaubt())) {
      throw new FahrerFehler(403, 'bv_nicht_erlaubt', 'Barverkauf am PC ist ausgeschaltet (Einstellungen → Lagerverkauf)');
    }
    const lager = await holeLager();
    if (!R.ortAuswahl(lager.orte).lagerorte.some((o) => o.id === k.lagerOrtId)) throw new FahrerFehler(400, 'lagerort_fehlt', 'Bitte einen Lagerort wählen');

    // Kunde nie aus der Eingabe übernehmen: aus der Bestellung oder aus dem Kundenstamm
    let bestellung = null, kunde = null;
    if (k.bestellId) {
      bestellung = await offeneBestellung(k.bestellId).catch(async (err) => {
        // Der erste Versuch kann gerade eben fertig geworden sein
        const alt = err.code === 'bestellung_nicht_offen' ? await store.zuVorgang(k.vorgang) : null;
        if (alt) return { alt };
        throw err;
      });
      if (bestellung.alt) return schonGespeichert(bestellung.alt);
      kunde = { nr: String(bestellung.kundeNr).slice(0, 20), name: bestellung.kundeName, adresse: bestellung.kundeAdresse };
    } else if (k.kundeNr) {
      const s = (await kundenstamm()).find((x) => String(x.id) === k.kundeNr);
      if (!s) throw new FahrerFehler(400, 'kunde_unbekannt', `Kunde ${k.kundeNr} ist nicht im Kundenstamm`);
      kunde = { nr: s.id, name: s.name, adresse: s.adresse };
    } else if (k.art === 'LS') throw new FahrerFehler(400, 'kunde_fehlt', 'Ein Lieferschein braucht einen Kunden');

    const bestellt = R.bestelltJeArtikel(bestellung?.positionen);
    const artikel = await artikelKarte([...bestellt.keys()]);
    const positionen = R.positionen(k.art, k.positionen, artikel, bestellt);
    const wer = req.session?.user;
    const r = await store.speichere({
      vorgang: k.vorgang, art: k.art, bestellId: k.bestellId, lagerOrtId: k.lagerOrtId, empfaenger: k.empfaenger,
      kundeNr: kunde?.nr || null, kundeName: kunde?.name ? String(kunde.name).slice(0, 160) : null, kundeAdresse: kunde?.adresse ? String(kunde.adresse).slice(0, 255) : null,
      verkaeufer: String(wer?.fullName || wer?.username || '').slice(0, 60) || null,
      positionen, summen: k.art === 'BV' ? R.summenAus(positionen) : null, eingabe, jetzt: new Date(uhr()),
    });
    if (r.doppelt) return schonGespeichert(r);
    console.log(`[Beleg] ${r.nummer} am PC erfasst (${wer?.username || '?'})${k.bestellId ? `, Bestellung ${k.bestellId}` : ''}`);
    res.status(201).json({ nummer: r.nummer });
  }));

  return router;
}

module.exports = { erstellePcBelegeRouter };
