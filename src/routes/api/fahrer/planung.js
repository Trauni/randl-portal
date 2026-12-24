/**
 * Fahrer-App (#518), Büro: Touren anlegen, Bestellungen zuordnen, sortieren, freigeben. Session + requireArea('fahrer.geraete').
 *
 *   GET    /api/fahrer-touren?von=&bis=              Touren (Standard: heute bis +14 Tage)
 *   POST   /api/fahrer-touren                        { datum, bezeichnung, employeeId, fahrzeug?, ladebasisId? }
 *   GET    /api/fahrer-touren/fahrer                 Fahrer-Auswahl (aktive Mitarbeiter)
 *   GET    /api/fahrer-touren/fahrzeuge              Fahrzeug-Auswahl: aktive Lagerorte der Art „fahrzeug“ (#727)
 *   GET    /api/fahrer-touren/kunden?q=              Kundensuche für Vorlagen (ab 2 Zeichen, nur Kunden mit Nummer)
 *   GET    /api/fahrer-touren/offene-bestellungen    Bestellungen, die in keiner aktiven Tour stecken
 *   GET    /api/fahrer-touren/dispo-status           Stand je Bestellung: offen, in Tour, von Hand ausgeliefert, nicht offen
 *   POST   /api/fahrer-touren/bestell-vermerk        { bestellIds, vermerk: ausgeliefert | offen } – von Hand aus der Dispo nehmen oder hineinholen
 *   GET    /api/fahrer-touren/vorlagen               Vorlagen mit Kunden in Reihenfolge
 *   POST   /api/fahrer-touren/vorlagen               { name, employeeId, fahrzeug?, ladebasisId?, kunden: [{ kundeNr, kundeName, lieferzeit?, hinweise? }] }
 *   PUT    /api/fahrer-touren/vorlagen/:vid          dasselbe, ersetzt die Vorlage
 *   DELETE /api/fahrer-touren/vorlagen/:vid
 *   POST   /api/fahrer-touren/aus-vorlage            { vorlageId, datum, bezeichnung? } → { tour, uebernommen, ohneBestellung, fehler }
 *   POST   /api/fahrer-touren/:id/als-vorlage        { name } – Vorlage aus den Stopps dieser Tour
 *   GET    /api/fahrer-touren/:id                    Tour mit Stopps
 *   PATCH  /api/fahrer-touren/:id                    Kopfdaten (nur Entwurf)
 *   DELETE /api/fahrer-touren/:id                    nur leere oder stornierte Tour, und nur ohne Belege (#625)
 *   GET    /api/fahrer-touren/:id/ladeliste         Ladeliste: Flaschen, Menge, Punkte nach ADR 1.1.3.6, erwartetes Leergut (#607)
 *   GET    /api/fahrer-touren/:id/druck             Ausdruck DIN A4 quer (HTML): Ladeliste und Tourliste wie SER (#686)
 *   GET    /api/fahrer-touren/:id/zuladungen       Vom Fahrer unterwegs zugeladene Ware (tour.zugeladen, #639)
 *   GET    /api/fahrer-touren/:id/tausche          Am Stopp getauschte Defekte (stopp.tausch, #734), mit Tauschbeleg und Unterschrift
 *   POST   /api/fahrer-touren/:id/tausche/:tauschId/storno  { grund } falsch erfassten Tausch am selben Tag stornieren (#737)
 *   GET    /api/fahrer-touren/:id/bestand           Fahrzeugbestand: geladen, zugeladen, geliefert, voll und Leergut an Bord, ADR-Punkte (#639)
 *   POST   /api/fahrer-touren/:id/buero-check       Büro-Check an der beendeten Tour: Fahrzeug abgeladen, Tour erledigt (#639)
 *   GET    /api/fahrer-touren/:id/protokoll         Vorgangsprotokoll der Tour: Büro-Aktionen mit wer, wann, Begründung (#625)
 *   DELETE /api/fahrer-touren/:id/buero-check       Büro-Check zurücknehmen (nicht mehr, sobald ein Beleg in Lexware steht, #644)
 *   POST   /api/fahrer-touren/:id/bestellungen       { bestellIds: [...] } → hängt je Bestellung einen Stopp an (Entwurf)
 *   PUT    /api/fahrer-touren/:id/reihenfolge        { stoppIds: [...] }
 *   PATCH  /api/fahrer-touren/:id/stopps/:stoppId    { lieferzeit?, hinweise?, adresse? }  (adresse: #579, von Hand nachtragen)
 *   DELETE /api/fahrer-touren/:id/stopps/:stoppId    Bestellung wird wieder frei
 *   GET    /api/fahrer-touren/:id/geraete            Geräte, auf die die laufende Tour umgesetzt werden kann (#544)
 *   POST   /api/fahrer-touren/:id/geraet             { geraetId } laufende Tour auf ein anderes Gerät umsetzen (#544)
 *   POST   /api/fahrer-touren/:id/fahrzeug           { fahrzeug, bestaetigt? } nach dem Start nachtragen (#727); 409 nachtrag_warnung = erst bestätigen
 *   GET    /api/fahrer-touren/:id/abweichungen       Stopps, die nicht mehr zur Bestellung im Shop passen (nur geplante Touren)
 *   POST   /api/fahrer-touren/:id/stopps/:stoppId/uebernehmen  Stopp auf den heutigen Stand der Bestellung bringen
 *   POST   /api/fahrer-touren/:id/:aktion            aktion = freigeben (nur mit Fahrzeug und Ladebasis, #727) | zurueck | stornieren { grund } (Pflicht, #625) | beenden
 *
 * Ladebasis der Tour: PUT /api/fahrer-ladebasen/touren/:tourId (#514).
 */
const express = require('express');
const { FahrerFehler } = require('../../../services/fahrerKrypto');
const plan = require('../../../services/fahrerPlanung');
const { rechneLadeliste, adrLuecken } = require('../../../services/fahrerLadeliste');
const { zuladungenAnsicht } = require('../../../services/fahrerZuladungen');
const { tauscheAnsicht } = require('../../../services/fahrerTausche');
const { rechneBestand } = require('../../../services/fahrerBestand');
const { druckDaten, druckHtml } = require('../../../services/fahrerTourDruck');
const { erstelleBestellAbgleich } = require('../../../services/fahrerBestellAbgleich');
const { fahrzeugAuswahl, fahrzeugOrt, nachtragWarnungen } = require('../../../utils/tourFahrzeug');
const { sicher } = require('./index');

const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const wer = (req) => text(req.session?.user?.fullName || req.session?.user?.username || '', 120) || null;
const ganzzahl = (v) => (v != null && v !== '' && Number.isInteger(Number(v)) ? Number(v) : null);
const heute = (jetzt) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(jetzt));
const plusTage = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const isoZeit = (v) => (v ? new Date(v).toISOString() : null);

const tourAnsicht = (t) => ({
  id: t.id, datum: t.datum, bezeichnung: t.bezeichnung, employeeId: t.employee_id, fahrerName: t.fahrer_name || null,
  fahrzeug: t.fahrzeug || null, ladebasisId: t.ladebasis_id ?? null, ladebasisName: t.ladebasis_name || null,
  status: t.status, version: t.version, beendetDurch: t.beendet_durch || null, stopps: Number(t.stopps) || 0,
  belege: Number(t.belege) || 0, // #625: mit Belegen nur stornieren, nicht löschen
  tausche: Number(t.tausche) || 0, // #734: dasselbe gilt mit getauschten Defekten
  // #639: Das Büro hat bestätigt, dass das Fahrzeug abgeladen ist. Die Tour gilt damit als erledigt.
  // #544: auf welchem Gerät die Tour läuft und von welchem sie zuletzt übernommen wurde
  geraet: t.geraet_id ? { id: t.geraet_id, kennung: t.geraet_kennung || null, letzterKontakt: isoZeit(t.geraet_gesehen) } : null,
  uebergabe: t.uebergeben_am ? { von: t.uebergeben_von_kennung || null, am: isoZeit(t.uebergeben_am), letzterKontakt: isoZeit(t.uebergeben_von_gesehen) } : null,
  bueroCheck: t.buero_check_am ? { am: new Date(t.buero_check_am).toISOString(), von: t.buero_check_von || null } : null,
});
/** Stopps, die gefahren werden: ohne einzeln stornierte. In einer stornierten Tour sind es alle, dort bleibt die Liste stehen. */
const gefahrene = (tour, liste) => (tour.status === 'storniert' ? liste : liste.filter((s) => s.status !== 'storniert'));

/**
 * #579: Hinweis für die Disposition, wenn der Fahrer mit der Adresse nicht hinfindet: 'fehlt' oder 'ohne_strasse'
 * (nur „PLZ Ort“, so bleibt es, wenn der Shop-Kunde keine Straße hat oder beim Anlegen nicht erreichbar war). Sonst null.
 * Adressen kommen als „Straße, PLZ Ort“ (fahrerPlanung.lieferadresse); ohne Komma fehlt die Straße.
 */
function adresseHinweis(adresse) {
  const a = String(adresse || '').trim();
  if (!a) return 'fehlt';
  return a.includes(',') ? null : 'ohne_strasse';
}

const stoppAnsicht = (s, tourStatus, bar) => ({
  id: s.id, reihenfolge: s.reihenfolge, auftragRef: s.auftrag_ref, bestellId: s.bestell_id || null, kundeNr: s.kunde_nr,
  kundeName: s.kunde_name, adresse: s.kunde_adresse || null, adresseHinweis: adresseHinweis(s.kunde_adresse),
  hinweise: s.hinweise || null, lieferzeit: s.lieferzeit || null,
  status: s.status, positionen: s.positionen,
  barzahler: bar.get(String(s.kunde_nr)) ?? null, // #735: laut Kundenstamm, null = unbekannt
  // #544: „schon erledigt“ gemeldet, der Beleg ist aber noch nicht da (liegt ungesendet auf dem ausgefallenen Gerät)
  // #734: Mit einem Tausch ist der Stopp auch ohne Beleg erledigt
  belegFehlt: s.status === 'beliefert' && s.belege != null && Number(s.belege) === 0 && !s.nurTausch,
  nurTausch: !!s.nurTausch,
  // #544: dieselbe Bestellung ist in einer anderen Tour schon beliefert (Beleg kam erst nach dem Neueinplanen)
  // Nur an offenen Stopps laufender Planung: Eine alte Tour, deren Rest später normal geliefert wurde, braucht keinen Hinweis.
  schonGeliefertTour: s.status === 'offen' && ['entwurf', 'freigegeben', 'unterwegs'].includes(tourStatus) && s.geliefert_tour ? s.geliefert_tour : null,
});

/**
 * @param {object} deps
 * @param {object} deps.store             Datenzugriff (services/fahrerTourPlanung.js)
 * @param {() => Promise<object[]>} deps.holeBestellungen  Bestellungen aus der Shop-API
 * @param {(q: string) => Promise<object[]>} [deps.sucheKunden]  Kundensuche in der Shop-API (nur lesen)
 * @param {(id: string) => Promise<object|null>} [deps.holeKunde]  Kundenzeile aus der Shop-API (nur lesen), für die Adresse
 * @param {() => Promise<object[]>} [deps.holeKundenstamm]  Kundenstamm (services/fahrerKundenstamm.js), für Telefon und Barzahler im A4-Ausdruck
 * @param {() => Promise<Map<string, boolean>>} [deps.holeBarzahler]  Barzahler je Kundennummer (#735), für die Stopps
 * @param {(id: string) => Promise<object|null>} [deps.holeBestellung]  eine Bestellung, sonst aus holeBestellungen gesucht
 * @param {object} [deps.einstellungen]   { lesen, setzen } (services/fahrerEinstellungen.js), für den Stichtag bestellungen_ab
 * @param {() => Promise<object[]>} [deps.holeLagerorte]  Lagerorte der Warenwirtschaft (services/wawiLager.js, nur lesen), für das Fahrzeug (#727)
 * @param {() => number} [deps.uhr]       Millisekunden, für Tests
 */
function erstellePlanungRouter({ store, holeBestellungen, sucheKunden = async () => [], holeKunde = async () => null, holeKundenstamm = async () => [], holeBarzahler = async () => new Map(), einstellungen = null, holeLagerorte = async () => [], uhr = Date.now,
  holeBestellung = async (id) => (await holeBestellungen()).find((b) => String(b?.id) === id) || null }) {
  const abgleich = erstelleBestellAbgleich({ store, holeBestellung, holeKunde, uhr });
  // Stichtag „Bestellungen ab“: je Anfrage einmal gelesen, gilt für Auswahlliste, Vorlage und Übernahme gleich
  const bestellungenAb = async () => (einstellungen ? (await einstellungen.lesen('bestellungen_ab')) || null : null);
  const offenOptionen = async () => ({
    abMs: plan.abMs(await bestellungenAb()), vermerke: store.bestellVermerke ? await store.bestellVermerke() : null,
  });
  const offenPruefer = async () => {
    const opts = await offenOptionen();
    return (b, belegt) => plan.istOffen(b, belegt, opts);
  };

  // Adresse aus dem Kundenstamm nachladen, wenn die Bestellung keine eigene Lieferadresse hat. Kurz gemerkt, damit die Liste nicht je Aufruf alle Kunden holt.
  const kundenCache = new Map();
  const KUNDEN_TTL_MS = 10 * 60 * 1000;
  async function kundeZu(customerId) {
    const alt = kundenCache.get(customerId);
    if (alt && uhr() - alt.zeit < KUNDEN_TTL_MS) return alt.kunde;
    let kunde = null;
    try { kunde = (await holeKunde(customerId)) || null; } catch { return null; } // Shop kurz nicht erreichbar: Adresse bleibt leer, nichts merken
    kundenCache.set(customerId, { kunde, zeit: uhr() });
    return kunde;
  }
  async function mitAdresse(bestellungen) {
    const offene = bestellungen.filter((b) => b.customer_id && !b.delivery_strasse);
    const ids = [...new Set(offene.map((b) => b.customer_id))];
    const kunden = new Map();
    for (let i = 0; i < ids.length; i += 8) {
      await Promise.all(ids.slice(i, i + 8).map(async (id) => kunden.set(id, await kundeZu(id))));
    }
    return bestellungen.map((b) => (kunden.get(b.customer_id) ? { ...b, kunde: kunden.get(b.customer_id) } : b));
  }
  const router = express.Router();

  async function oder404(id) {
    const n = ganzzahl(id);
    const t = n == null ? null : await store.tourNachId(n);
    if (!t) throw new FahrerFehler(404, 'tour_nicht_gefunden', 'Tour nicht gefunden');
    return t;
  }

  /**
   * Fahrzeug aus der Eingabe (#727): leer, unverändert (auch ein alter Freitext) oder eines aus der Auswahl.
   * Gespeichert wird der Text des Lagerorts, damit der Abgleich ihn findet.
   */
  async function fahrzeugAus(eingabe, alt = null) {
    const f = text(eingabe, 40);
    if (!f) return null;
    if (f === String(alt || '').trim()) return alt;
    const ort = fahrzeugOrt(await holeLagerorte(), f);
    if (!ort) throw new FahrerFehler(400, 'fahrzeug_unbekannt', `Fahrzeug „${f}“ ist kein aktiver Lagerort. Anlegen unter Einstellungen → Lagerorte`);
    return ort.fahrzeug.trim();
  }

  async function kopfAus(k, alt = {}) {
    const datum = 'datum' in k ? text(k.datum, 10) : alt.datum;
    if (!DATUM.test(datum || '')) throw new FahrerFehler(400, 'ungueltig', 'Datum fehlt (JJJJ-MM-TT)');
    const bezeichnung = 'bezeichnung' in k ? text(k.bezeichnung, 120) : alt.bezeichnung;
    if (!bezeichnung) throw new FahrerFehler(400, 'ungueltig', 'Bezeichnung fehlt');
    const employeeId = 'employeeId' in k ? ganzzahl(k.employeeId) : alt.employee_id;
    if (employeeId == null) throw new FahrerFehler(400, 'ungueltig', 'Fahrer fehlt');
    return {
      datum, bezeichnung, employeeId,
      fahrzeug: 'fahrzeug' in k ? await fahrzeugAus(k.fahrzeug, alt.fahrzeug) : alt.fahrzeug ?? null,
      ladebasisId: 'ladebasisId' in k ? ganzzahl(k.ladebasisId) : alt.ladebasis_id ?? null,
    };
  }

  router.get('/', sicher(async (req, res) => {
    const von = DATUM.test(req.query.von || '') ? req.query.von : heute(uhr());
    const bis = DATUM.test(req.query.bis || '') ? req.query.bis : plusTage(von, 14);
    res.json((await store.touren({ von, bis })).map(tourAnsicht));
  }));

  router.post('/', sicher(async (req, res) => {
    const kopf = await kopfAus(req.body || {});
    const t = await store.legeAn({ ...kopf, erstelltVon: req.session?.user?.id ?? null });
    res.status(201).json(tourAnsicht(t));
  }));

  router.get('/fahrer', sicher(async (req, res) => res.json(await store.fahrer())));

  router.get('/fahrzeuge', sicher(async (req, res) => res.json(fahrzeugAuswahl(await holeLagerorte()))));

  router.get('/kunden', sicher(async (req, res) => {
    const q = text(req.query.q, 60);
    if (q.length < 2) return res.json([]);
    res.json((await sucheKunden(q)).map(plan.kundeAnsicht).filter(Boolean));
  }));

  /** Einstellungen der Disposition: Stichtag „Bestellungen ab“ (deutsche Zeit, JJJJ-MM-TTTHH:MM, leer = alle). */
  router.get('/einstellungen', sicher(async (req, res) => res.json({ bestellungenAb: await bestellungenAb() })));

  router.put('/einstellungen', sicher(async (req, res) => {
    if (!einstellungen) throw new FahrerFehler(503, 'nicht_eingerichtet', 'Einstellungen sind nicht eingerichtet');
    const wert = String(req.body?.bestellungenAb ?? '').trim();
    if (wert && plan.abMs(wert) == null) throw new FahrerFehler(400, 'ungueltig', 'Bestellungen ab: Datum und Uhrzeit im Format JJJJ-MM-TTTHH:MM');
    await einstellungen.setzen('bestellungen_ab', wert || null, req.session?.user?.id);
    console.log(`[Tourplanung] Bestellungen ab ${wert || '(alle)'} von ${req.session?.user?.username}`);
    res.json({ bestellungenAb: wert || null });
  }));

  router.get('/offene-bestellungen', sicher(async (req, res) => {
    const istOffen = await offenPruefer();
    const belegt = await store.belegteBestellungen();
    const offen = await mitAdresse((await holeBestellungen()).filter((b) => b && b.id != null && istOffen(b, belegt)));
    const ansicht = offen.map(plan.bestellAnsicht);
    // #607: Hinweis an Bestellungen, deren Artikel für die Ladeliste noch ADR-Angaben brauchen
    const stamm = store.artikelFuerLadeliste ? await store.artikelFuerLadeliste(ansicht.flatMap((b) => b.positionen.map((p) => p.artikelNr))) : null;
    res.json(stamm ? ansicht.map((b) => ({ ...b, adrFehlt: adrLuecken(b.positionen.map((p) => p.artikelNr), stamm) })) : ansicht);
  }));

  const dispoStand = async (liste) => {
    const [touren, opts] = [await store.tourenZuBestellungen(), await offenOptionen()];
    return Object.fromEntries(liste.filter((b) => b && b.id != null).map((b) => [String(b.id), plan.dispoStatus(b, touren, opts)]).filter(([, s]) => s));
  };
  router.get('/dispo-status', sicher(async (req, res) => res.json(await dispoStand(await holeBestellungen()))));

  /** Von Hand: schon ausgeliefert (z. B. mit SER gefahren) oder doch noch offen. Ändert nur das Portal, nicht Shop oder SER. */
  router.post('/bestell-vermerk', sicher(async (req, res) => {
    const vermerk = req.body?.vermerk;
    if (!['ausgeliefert', 'offen'].includes(vermerk)) throw new FahrerFehler(400, 'ungueltig', 'vermerk muss ausgeliefert oder offen sein');
    const ids = [...new Set((Array.isArray(req.body?.bestellIds) ? req.body.bestellIds : []).map(String))];
    if (!ids.length) throw new FahrerFehler(400, 'ungueltig', 'bestellIds fehlt');
    const alle = new Map((await holeBestellungen()).filter((b) => b && b.id != null).map((b) => [String(b.id), b]));
    const [touren, opts] = [await store.tourenZuBestellungen(), await offenOptionen()];
    const eintraege = ids.map((id) => {
      const b = alle.get(id);
      const name = b?.customer_name || id;
      if (!b) throw new FahrerFehler(404, 'bestellung_nicht_gefunden', `Bestellung ${id} nicht gefunden`);
      if (b.status === 'cancelled') throw new FahrerFehler(409, 'bestellung_storniert', `Bestellung ${name} ist storniert`);
      const t = touren.get(id);
      if (t) throw new FahrerFehler(409, 'bestellung_belegt', `Bestellung ${name} steckt in der Tour „${t.bezeichnung}“ vom ${t.datum.split('-').reverse().join('.')}`);
      const beleg = opts.vermerke?.get(id)?.beleg;
      if (beleg) throw new FahrerFehler(409, 'bestellung_hat_beleg', `Zu Bestellung ${name} gibt es den Beleg ${beleg}. Zum Öffnen erst den Beleg stornieren`);
      // „offen“ nur festhalten, wenn die Bestellung ohne Vermerk nicht offen wäre
      return { id, vermerk: vermerk === 'offen' && plan.istOffen(b, touren, { ...opts, vermerke: null }) ? null : vermerk };
    });
    await store.setzeBestellVermerke(eintraege, { von: wer(req), jetzt: new Date(uhr()) });
    console.log(`[Tourplanung] ${ids.length} Bestellung(en) auf „${vermerk}“ von ${req.session?.user?.username}`);
    res.json(await dispoStand(ids.map((id) => alle.get(id))));
  }));

  // ── Vorlagen (müssen vor '/:id' stehen) ──
  const vorlageAnsicht = (v) => ({
    id: v.id, name: v.name, employeeId: v.employee_id, fahrerName: v.fahrer_name || null, fahrzeug: v.fahrzeug || null,
    ladebasisId: v.ladebasis_id ?? null, ladebasisName: v.ladebasis_name || null,
    kunden: v.kunden.map((k) => ({ kundeNr: k.kunde_nr, kundeName: k.kunde_name, lieferzeit: k.lieferzeit || null, hinweise: k.hinweise || null })),
  });

  async function vorlageAus(k, fahrzeugAlt = null) {
    const name = text(k.name, 120);
    if (!name) throw new FahrerFehler(400, 'ungueltig', 'Name der Vorlage fehlt');
    const employeeId = ganzzahl(k.employeeId);
    if (employeeId == null) throw new FahrerFehler(400, 'ungueltig', 'Fahrer fehlt');
    const kunden = (Array.isArray(k.kunden) ? k.kunden : []).map((x) => ({
      kundeNr: text(x?.kundeNr, 20), kundeName: text(x?.kundeName, 160), lieferzeit: text(x?.lieferzeit, 60) || null, hinweise: text(x?.hinweise, 500) || null,
    }));
    if (kunden.some((x) => !x.kundeNr || !x.kundeName)) throw new FahrerFehler(400, 'ungueltig', 'Kunde ohne Nummer oder Name');
    if (new Set(kunden.map((x) => x.kundeNr)).size !== kunden.length) throw new FahrerFehler(400, 'ungueltig', 'Kunde kommt doppelt vor');
    return { name, employeeId, fahrzeug: await fahrzeugAus(k.fahrzeug, fahrzeugAlt), ladebasisId: ganzzahl(k.ladebasisId), kunden };
  }

  router.get('/vorlagen', sicher(async (req, res) => res.json((await store.vorlagen()).map(vorlageAnsicht))));

  router.post('/vorlagen', sicher(async (req, res) => {
    const id = await store.speichereVorlage(null, await vorlageAus(req.body || {}));
    res.status(201).json(vorlageAnsicht(await store.vorlageNachId(id)));
  }));

  router.put('/vorlagen/:vid', sicher(async (req, res) => {
    const id = ganzzahl(req.params.vid);
    const alt = id == null ? null : await store.vorlageNachId(id);
    if (!alt) throw new FahrerFehler(404, 'vorlage_nicht_gefunden', 'Vorlage nicht gefunden');
    await store.speichereVorlage(id, await vorlageAus(req.body || {}, alt.fahrzeug));
    res.json(vorlageAnsicht(await store.vorlageNachId(id)));
  }));

  router.delete('/vorlagen/:vid', sicher(async (req, res) => {
    if (!(await store.loescheVorlage(ganzzahl(req.params.vid)))) throw new FahrerFehler(404, 'vorlage_nicht_gefunden', 'Vorlage nicht gefunden');
    res.json({ ok: true });
  }));

  /** Neue Tour aus Vorlage: Fahrer, Fahrzeug, Ladebasis aus der Vorlage; Stopps aus den offenen Bestellungen der Stammkunden. */
  router.post('/aus-vorlage', sicher(async (req, res) => {
    const vorlage = await store.vorlageNachId(ganzzahl(req.body?.vorlageId));
    if (!vorlage) throw new FahrerFehler(404, 'vorlage_nicht_gefunden', 'Vorlage nicht gefunden');
    const datum = text(req.body?.datum, 10);
    if (!DATUM.test(datum)) throw new FahrerFehler(400, 'ungueltig', 'Datum fehlt (JJJJ-MM-TT)');
    const istOffen = await offenPruefer();
    const belegt = await store.belegteBestellungen();
    const vorlagenKunden = new Set(vorlage.kunden.map((k) => k.kunde_nr));
    const passende = (await holeBestellungen()).filter((b) => b && b.id != null && istOffen(b, belegt) && vorlagenKunden.has(plan.bestellAnsicht(b).kundeNr));
    const offen = await mitAdresse(passende);
    const { stopps, ohneBestellung, fehler } = plan.stoppsAusVorlage(vorlage.kunden, offen);
    const fehlen = new Set(await store.unbekannteArtikel([...new Set(stopps.flatMap((s) => s.positionen.map((p) => p.artikelNr)))]));
    const t = await store.legeAn({
      datum, bezeichnung: text(req.body?.bezeichnung, 120) || vorlage.name, employeeId: vorlage.employee_id,
      fahrzeug: vorlage.fahrzeug, ladebasisId: vorlage.ladebasis_id, erstelltVon: req.session?.user?.id ?? null,
    });
    let uebernommen = 0;
    for (const s of stopps) {
      const unbekannt = s.positionen.filter((p) => fehlen.has(p.artikelNr)).map((p) => p.artikelNr);
      if (unbekannt.length) { fehler.push({ bestellId: s.bestellId, kundeNr: s.kundeNr, grund: `Artikel nicht im Stamm: ${unbekannt.join(', ')}` }); continue; }
      try {
        await store.fuegeStoppHinzu(t.id, s);
        uebernommen += 1;
      } catch (err) {
        if (!(err instanceof FahrerFehler)) throw err;
        fehler.push({ bestellId: s.bestellId, kundeNr: s.kundeNr, grund: err.message });
      }
    }
    res.status(201).json({ tour: tourAnsicht(await store.tourNachId(t.id)), uebernommen, ohneBestellung, fehler });
  }));

  /** Vorlage aus einer vorhandenen Tour: Fahrer, Fahrzeug, Ladebasis und die Kunden in Stopp-Reihenfolge. */
  router.post('/:id/als-vorlage', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const kunden = plan.vorlageKundenAusStopps(await store.stopps(t.id));
    if (!kunden.length) throw new FahrerFehler(422, 'tour_leer', 'Tour ohne Stopps kann keine Vorlage werden');
    const id = await store.speichereVorlage(null, await vorlageAus({
      name: req.body?.name, employeeId: t.employee_id, fahrzeug: t.fahrzeug, ladebasisId: t.ladebasis_id, kunden,
    }, t.fahrzeug));
    res.status(201).json(vorlageAnsicht(await store.vorlageNachId(id)));
  }));

  router.get('/:id', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const [stoppListe, bar] = await Promise.all([store.stopps(t.id), holeBarzahler()]);
    res.json({ ...tourAnsicht(t), stoppListe: stoppListe.map((s) => stoppAnsicht(s, t.status, bar)) });
  }));

  router.get('/:id/ladeliste', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const stoppListe = gefahrene(t, await store.stopps(t.id));
    const nummern = stoppListe.flatMap((s) => s.positionen.map((p) => p.artikelNr));
    const artikel = await store.artikelFuerLadeliste(nummern);
    res.json(rechneLadeliste(stoppListe.map((s) => ({ id: s.id, kundeName: s.kunde_name, positionen: s.positionen })), artikel));
  }));

  // #686: Tour als DIN-A4-Ausdruck (HTML zum Drucken): Ladeliste und Tourliste wie bisher aus SER.
  // Telefon und Barzahler aus dem Kundenstamm; ist der Shop nicht erreichbar, druckt die Liste ohne diese beiden.
  router.get('/:id/druck', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const stoppListe = gefahrene(t, await store.stopps(t.id));
    const artikel = await store.artikelFuerLadeliste(stoppListe.flatMap((s) => s.positionen.map((p) => p.artikelNr)));
    let kunden = new Map();
    try { kunden = new Map((await holeKundenstamm()).map((k) => [String(k.id), k])); } catch (err) { console.error(`[Tourplanung] Ausdruck ohne Kundenstamm: ${err.message}`); }
    const adr = rechneLadeliste(stoppListe.map((s) => ({ id: s.id, kundeName: s.kunde_name, positionen: s.positionen })), artikel);
    res.type('html').set('Cache-Control', 'no-store').send(druckHtml(druckDaten(t, stoppListe, artikel, kunden, adr), { gedruckt: new Date(uhr()) }));
  }));

  router.get('/:id/zuladungen', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    res.json(zuladungenAnsicht(await store.zuladungen(t.id)));
  }));

  router.get('/:id/tausche', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const d = tauscheAnsicht(await store.tausche(t.id));
    res.json({ ...d, tausche: d.tausche.map((x) => ({ ...x, stornierbar: !tauschStornoSperre(x) })) });
  }));

  /** Warum ein Tausch nicht (mehr) storniert werden kann (#737), oder null. Nur am selben Tag, wie bei Quittung und Barverkauf. */
  function tauschStornoSperre(x) {
    if (x.storniert) return 'Der Tausch ist schon storniert';
    if (!x.zeit || heute(x.zeit) !== heute(uhr())) return 'Ein Tausch lässt sich nur am selben Tag stornieren. Danach bitte im Lager von Hand ausgleichen';
    return null;
  }

  router.post('/:id/tausche/:tauschId/storno', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const x = tauscheAnsicht(await store.tausche(t.id)).tausche.find((y) => y.id === req.params.tauschId);
    if (!x) throw new FahrerFehler(404, 'tausch_nicht_gefunden', 'Diesen Tausch gibt es auf der Tour nicht');
    const sperre = tauschStornoSperre(x);
    if (sperre) throw new FahrerFehler(409, 'nicht_stornierbar', sperre);
    const grund = plan.stornoGrund(req.body?.grund);
    if (!(await store.storniereTausch(t.id, x.id, { am: new Date(uhr()), von: wer(req), grund }))) {
      throw new FahrerFehler(409, 'nicht_stornierbar', 'Der Tausch ist inzwischen schon storniert');
    }
    console.log(`[Tourplanung] Tour ${t.id}: Tausch ${x.id} storniert von ${req.session?.user?.username}: ${grund}`);
    res.json({ ok: true });
  }));

  router.get('/:id/bestand', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const [stoppListe, ereignisse, geliefert, tausche] = await Promise.all([store.stopps(t.id), store.zuladungen(t.id), store.geliefertJeArtikel(t.id), store.tausche(t.id)]);
    const getauscht = tauscheAnsicht(tausche).summe;
    const zugeladen = zuladungenAnsicht(ereignisse).summe;
    const nummern = [...stoppListe.flatMap((s) => s.positionen.map((p) => p.artikelNr)), ...zugeladen.map((z) => z.artikelNr), ...geliefert.map((g) => g.artikelNr), ...getauscht.map((x) => x.artikelNr)];
    const artikel = await store.artikelFuerLadeliste(nummern);
    res.json(rechneBestand({ stopps: stoppListe, zugeladen, geliefert, getauscht, artikel }));
  }));

  router.get('/:id/protokoll', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const zeilen = store.protokoll ? await store.protokoll(t.id) : [];
    res.json(zeilen.map((z) => ({ id: z.id, aktion: z.aktion, von: z.von || null, am: new Date(z.am).toISOString(), grund: z.grund || null })));
  }));

  router.post('/:id/buero-check', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    if (t.status !== 'beendet') throw new FahrerFehler(409, 'status_unpassend', `Tour ist „${t.status}“, der Büro-Check geht erst nach dem Ende der Tour`);
    if (t.buero_check_am) throw new FahrerFehler(409, 'schon_geprueft', 'Der Büro-Check ist schon gemacht');
    const u = req.session?.user;
    const von = text(u?.fullName || u?.username || '', 120) || null;
    if (!(await store.setzeBueroCheck(t.id, { von, jetzt: new Date(uhr()) }))) {
      throw new FahrerFehler(409, 'status_unpassend', 'Der Status der Tour hat sich inzwischen geändert');
    }
    if (store.protokolliere) await store.protokolliere(t.id, { aktion: 'buero_check', von, am: new Date(uhr()) });
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  router.delete('/:id/buero-check', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    if (!t.buero_check_am) throw new FahrerFehler(409, 'nicht_geprueft', 'Für diese Tour gibt es keinen Büro-Check');
    // #644: Lieferscheine entstehen erst nach dem Abschluss; stehen schon welche in Lexware, bleibt die Tour abgeschlossen
    const inLexware = store.lexwareBelege ? await store.lexwareBelege(t.id) : 0;
    if (inLexware) throw new FahrerFehler(409, 'schon_in_lexware', `${inLexware === 1 ? 'Ein Beleg' : `${inLexware} Belege`} dieser Tour ${inLexware === 1 ? 'steht' : 'stehen'} schon als Lieferschein in Lexware, der Büro-Check bleibt`);
    if (!(await store.loescheBueroCheck(t.id))) throw new FahrerFehler(409, 'nicht_geprueft', 'Für diese Tour gibt es keinen Büro-Check');
    if (store.protokolliere) await store.protokolliere(t.id, { aktion: 'buero_check_zurueck', von: wer(req), am: new Date(uhr()) });
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  router.patch('/:id', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeBearbeitbar(t);
    if (!(await store.aendereKopf(t.id, await kopfAus(req.body || {}, t)))) throw new FahrerFehler(409, 'tour_gesperrt', 'Tour ist nicht mehr im Entwurf');
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  router.delete('/:id', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeLoeschbar(t, Number(t.stopps) || 0, Number(t.belege) || 0, Number(t.tausche) || 0);
    if (!(await store.loesche(t.id, { von: wer(req), am: new Date(uhr()) }))) {
      throw new FahrerFehler(409, 'tour_hat_belege', 'Zur Tour ist inzwischen ein Beleg oder Tausch eingegangen, sie lässt sich nur stornieren');
    }
    res.json({ id: t.id });
  }));

  router.post('/:id/bestellungen', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeBearbeitbar(t);
    const ids = [...new Set((Array.isArray(req.body?.bestellIds) ? req.body.bestellIds : []).map(String))];
    if (!ids.length) throw new FahrerFehler(400, 'ungueltig', 'bestellIds fehlt');
    const gewaehlt = new Set(ids);
    const istOffen = await offenPruefer();
    const alle = new Map((await mitAdresse((await holeBestellungen()).filter((b) => gewaehlt.has(String(b.id))))).map((b) => [String(b.id), b]));
    const belegt = await store.belegteBestellungen();
    // Erst alles prüfen und umbauen, dann buchen: Fehler in der dritten Bestellung lassen keine halbe Auswahl zurück.
    const stopps = ids.map((id) => {
      const b = alle.get(id);
      if (!b || !istOffen(b, belegt)) throw new FahrerFehler(409, 'bestellung_nicht_offen', `Bestellung ${id} ist nicht (mehr) offen`);
      return plan.stoppAusBestellung(b);
    });
    const fehlen = await store.unbekannteArtikel([...new Set(stopps.flatMap((s) => s.positionen.map((p) => p.artikelNr)))]);
    if (fehlen.length) throw new FahrerFehler(422, 'artikel_unbekannt', `Artikel nicht im Stamm: ${fehlen.join(', ')}`);
    const stoppIds = [];
    for (const s of stopps) stoppIds.push(await store.fuegeStoppHinzu(t.id, s));
    res.status(201).json({ stoppIds });
  }));

  router.put('/:id/reihenfolge', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeBearbeitbar(t);
    const ids = Array.isArray(req.body?.stoppIds) ? req.body.stoppIds.map(ganzzahl) : [];
    if (ids.some((i) => i == null) || new Set(ids).size !== ids.length) throw new FahrerFehler(400, 'ungueltig', 'stoppIds ungültig');
    await store.sortiere(t.id, ids);
    res.json({ ok: true });
  }));

  router.patch('/:id/stopps/:stoppId', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeBearbeitbar(t);
    const stoppId = ganzzahl(req.params.stoppId);
    const alt = (await store.stopps(t.id)).find((s) => s.id === stoppId);
    if (!alt) throw new FahrerFehler(404, 'stopp_nicht_gefunden', 'Stopp gehört nicht zu dieser Tour');
    const k = req.body || {};
    await store.aendereStopp(t.id, stoppId, {
      lieferzeit: 'lieferzeit' in k ? text(k.lieferzeit, 60) || null : alt.lieferzeit,
      hinweise: 'hinweise' in k ? text(k.hinweise, 500) || null : alt.hinweise,
      // #579: Adresse von Hand nachtragen, wenn sie aus dem Shop nicht vollständig kam
      kundeAdresse: 'adresse' in k ? text(k.adresse, 255) || null : alt.kunde_adresse,
    });
    res.json({ ok: true });
  }));

  router.delete('/:id/stopps/:stoppId', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeBearbeitbar(t);
    await store.entferneStopp(t.id, ganzzahl(req.params.stoppId));
    res.json({ ok: true });
  }));

  /** Geräte für diese Tour (#544). Ein Notfall-Handy gehört einem Fahrer, darum nur das eigene und Handys ohne Zuordnung. */
  async function geraeteFuer(t) {
    return (await store.tourGeraete()).filter((g) => g.rolle !== 'notfall' || !g.employee_id || g.employee_id === t.employee_id);
  }

  router.get('/:id/geraete', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    res.json((await geraeteFuer(t)).map((g) => ({
      id: g.id, kennung: g.kennung, rolle: g.rolle, bezeichnung: g.bezeichnung || null, letzterKontakt: isoZeit(g.zuletzt_gesehen), hier: g.id === t.geraet_id,
    })));
  }));

  router.post('/:id/geraet', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    // Vor dem Start gehört eine Tour keinem Gerät: Jedes Gerät des Fahrers kann sie laden.
    if (t.status !== 'unterwegs') throw new FahrerFehler(409, 'status_unpassend', `Tour ist „${t.status}“, ein anderes Gerät geht nur bei einer laufenden Tour`);
    // Ein Gerät lädt nur Touren von heute; eine ältere wäre dort nicht zu sehen und das alte Gerät könnte sie nicht mehr beenden.
    if (t.datum !== heute(uhr())) throw new FahrerFehler(409, 'nicht_heute', 'Nur eine Tour von heute kann auf ein anderes Gerät. Diese bitte im Büro beenden');
    const ziel = (await geraeteFuer(t)).find((g) => g.id === ganzzahl(req.body?.geraetId));
    if (!ziel) throw new FahrerFehler(400, 'geraet_ungeeignet', 'Dieses Gerät kann die Tour nicht übernehmen (nicht gekoppelt, gesperrt oder von einem anderen Fahrer)');
    if (ziel.id === t.geraet_id) throw new FahrerFehler(409, 'schon_hier', `Die Tour läuft schon auf ${ziel.kennung}`);
    const jetzt = new Date(uhr());
    if (!(await store.setzeGeraet({ tourId: t.id, vonGeraetId: t.geraet_id, nachGeraetId: ziel.id, jetzt, von: wer(req), grund: `${t.geraet_kennung || '?'} → ${ziel.kennung} (Büro)` }))) {
      throw new FahrerFehler(409, 'status_unpassend', 'Die Tour hat sich inzwischen geändert');
    }
    console.log(`[Tourplanung] Tour ${t.id} umgesetzt: ${t.geraet_kennung || '?'} → ${ziel.kennung} von ${req.session?.user?.username}`);
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  /**
   * Fahrzeug nach dem Start nachtragen (#727): Der Abgleich der Warenwirtschaft bucht Ladung und Lieferscheine dann von selbst.
   * Gibt es etwas zu bedenken (z. B. Ladebasis nach dem Start gezählt), kommt erst die Warnung; eingetragen wird dann nur mit bestaetigt = true.
   */
  router.post('/:id/fahrzeug', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    plan.pruefeFahrzeugNachtrag(t);
    const fahrzeug = await fahrzeugAus(req.body?.fahrzeug);
    if (!fahrzeug) throw new FahrerFehler(400, 'ungueltig', 'Fahrzeug fehlt');
    const warnungen = nachtragWarnungen(t, fahrzeug, await holeLagerorte());
    if (warnungen.length && req.body?.bestaetigt !== true) throw new FahrerFehler(409, 'nachtrag_warnung', warnungen.join(' '));
    const grund = [fahrzeug, warnungen.length && `trotz Warnung: ${warnungen.join(' ')}`].filter(Boolean).join(', ').slice(0, 500);
    if (!(await store.trageFahrzeugNach({ tourId: t.id, fahrzeug, jetzt: new Date(uhr()), von: wer(req), grund }))) {
      throw new FahrerFehler(409, 'status_unpassend', 'Die Tour hat sich inzwischen geändert');
    }
    console.log(`[Tourplanung] Tour ${t.id}: Fahrzeug ${fahrzeug} nachgetragen von ${req.session?.user?.username}`);
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  /**
   * Welche Stopps passen nicht mehr zur Bestellung? Fängt Touren, die vor dem automatischen Abgleich geplant wurden, und
   * Bestellungen, die am Portal vorbei geändert wurden. { [stoppId]: { storniert, aenderungen } }, leer = alles passt.
   */
  router.get('/:id/abweichungen', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    if (!['entwurf', 'freigegeben'].includes(t.status)) return res.json({});
    const liste = (await store.stopps(t.id)).filter((s) => s.bestell_id && s.status === 'offen');
    if (!liste.length) return res.json({});
    const alle = new Map((await holeBestellungen()).filter((b) => b && b.id != null).map((b) => [String(b.id), b]));
    const paare = liste.map((s) => [s.id, alle.has(s.bestell_id) ? plan.stoppAbweichung(s, alle.get(s.bestell_id)) : null]).filter(([, a]) => a);
    res.json(Object.fromEntries(paare.map(([id, a]) => [id, { storniert: !!a.storniert, aenderungen: a.aenderungen }])));
  }));

  router.post('/:id/stopps/:stoppId/uebernehmen', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    res.json(await abgleich.uebernehmen(t.id, ganzzahl(req.params.stoppId), { von: wer(req) }));
  }));

  router.post('/:id/:aktion', sicher(async (req, res) => {
    const t = await oder404(req.params.id);
    const nach = plan.wechsel(req.params.aktion, t);
    if (nach === 'freigegeben') {
      const liste = gefahrene(t, await store.stopps(t.id));
      if (!liste.length) throw new FahrerFehler(422, 'tour_leer', 'Tour ohne Stopps kann nicht freigegeben werden');
      plan.pruefeFreigabe(t);
    }
    // #625: Storno nur mit Begründung; jeder Statuswechsel im Büro steht im Protokoll der Tour
    const grund = nach === 'storniert' ? plan.stornoGrund(req.body?.grund) : null;
    const von = [t.status]; // Rennen mit dem Tablet: nur wechseln, wenn der Status noch so ist
    if (!(await store.setzeStatus(t.id, req.params.aktion, von, nach, new Date(uhr()), { von: wer(req), grund }))) {
      throw new FahrerFehler(409, 'status_unpassend', 'Der Status der Tour hat sich inzwischen geändert');
    }
    res.json(tourAnsicht(await store.tourNachId(t.id)));
  }));

  return router;
}

module.exports = { erstellePlanungRouter };
