/**
 * Fahrer-App (#542): Tagesdaten laden und Ereignisse aus der Outbox annehmen. Konzept #513 Abschnitt 5, 6 und 8.
 *
 *   GET  /api/fahrer/heute        Bearer → { datum, stand, geraet: { kennung, lsStand, bvStand }, touren, kunden, artikel, andereGeraete }
 *                                 je Tour auch ladebasis: { name, adresse } | null (#514)
 *                                 Lager-Gerät (#516): keine Touren, dafür der ganze Kundenstamm und stornoPin (nur Hash)
 *                                 Fahrer-Tablet und Notfall-Handy (#612): dazu wahlweise kundenstamm: { stand, kunden: [{ id, name,
 *                                 adresse, barzahler, aktiv }] }. Mit ?kundenstammStand=<Stand des Geräts> fehlt das Feld, wenn sich
 *                                 nichts geändert hat. Es fehlt auch, wenn der Shop nicht (rechtzeitig) antwortet: Die Touren hängen
 *                                 nie am Kundenstamm, das Gerät behält seinen alten.
 *                                 Artikelstamm (#626): artikelStand geht immer mit. Mit ?artikelStand=<Stand des Geräts> fehlt das
 *                                 Feld artikel, wenn sich nichts geändert hat (gilt auch für Lager-Geräte). Je Artikel leergewichtKg (#572).
 *                                 app (#666): { versionCode, versionName, url } der neuesten hochgeladenen Fahrer-App, sonst null.
 *                                 Übernahme (#544): je Tour gebucht: { belege: [{ lsNummer, stoppId, kennung, positionen }], zuladungen }
 *                                 (was im Portal schon zur Tour steht, von allen Geräten) und uebernommen: { von, am, letzterKontakt } | null.
 *                                 andereGeraete: [{ tourId, name, kennung, letzterKontakt, stopps, erledigt }]
 *   POST /api/fahrer/tour/:id/uebernehmen  Bearer → { tourId, von, letzterKontakt } Laufende Tour auf dieses Gerät umsetzen (#544).
 *                                 Das bisherige Gerät lädt sie nicht mehr; seine Belege werden weiter angenommen (nach_uebergabe).
 *   GET  /api/fahrer/tour/:id/geraet       Bearer → { tourId, status, hier, kennung } Läuft die Tour noch auf diesem Gerät? (#544)
 *   POST /api/fahrer/ereignisse   Bearer, { ereignisse: [...] } → { ergebnisse: [{ id, status, code?, meldung?, markierung? }], lsStand, bvStand }
 *
 * Ereignisse kommen so, wie die App sie in die Outbox schreibt (fahrer-app/www/speicher.js):
 *   { id: <UUID>, lfd, typ, geraet: <Kennung>, zeit: <ISO>, ...Nutzdaten in snake_case }
 * Antwort pro UUID: ok (gebucht), doppelt (war schon gebucht), fehler (fachlich abgelehnt, bleibt im Büro sichtbar).
 * Die Antwort ist immer 200, solange Anmeldung und Format des Stapels stimmen.
 *
 * Grundsatz: Ein Beleg mit Kundenunterschrift wird nie verworfen. Belege nach Büro-Ende, nach Übergabe
 * aufs Notfall-Handy oder zu stornierten Touren werden angenommen und markiert.
 *
 * Lagerverkauf (#516, Konzept #513 Abschnitt 11): Ein Lager-Gerät schickt Lieferscheine (LS-…) und Barverkäufe (BV-…,
 * eigener Nummernkreis) ohne Tour, mit kunde_nr, verkaeufer, zahlart, summen und Preisen je Position.
 * beleg.storniert storniert einen Barverkauf desselben Geräts am Tag des Verkaufs; der Beleg bleibt bestehen.
 *
 * Quittung von der Tour (#558, Entscheidung Klaus 10.12.2026): Ein Fahrer-Gerät schickt für Barzahler statt des
 * Lieferscheins eine BV-Nummer aus dem BV-Nummernkreis des Geräts, mit tour_id und Stopp (oder manuell: true), zahlart bar,
 * summen und Preisen je Position. Das Portal behandelt sie wie den Barverkauf am Lager: Der Stopp wird „beliefert“, der
 * Betrag steht in Belegliste und Sammelmail, einen Lexware-Lieferschein gibt es nicht. BV ohne tour_id bleibt dem Lager
 * vorbehalten. Der BV-Stand geht darum an jedes Gerät (Kopplung, /ich, /heute, Antwort auf Ereignisse). Storno am Gerät
 * gibt es für die Quittung nicht (beleg.storniert bleibt beim Lager).
 *
 * Neuer Beleg ohne Bestellung (#615, #646): beleg.erstellt von einem Tour-Gerät mit manuell: true, tour_id, ohne Stopp,
 * mit kunde_nr, kunde_name und kunde_adresse aus der Kundensuche der App. Der Beleg hängt an der Tour, trägt den Kunden
 * so, wie er auf dem Gerät stand, und das Kennzeichen „ohne Bestellung“. Ein Stopp wird dafür nicht angelegt.
 *
 * Zuladen (#616): tour.zugeladen { tour_id, zugeladen_am, adr_punkte, positionen: [{ artikelId, bezeichnung, zugeladen, leergutAb }] }
 * wird nur im Original gespeichert, Tour und Stopps bleiben unverändert. Ausgewertet wird es später (#572).
 *
 * Schon erledigt (#544, Konzept 6.1): stopp.schon_erledigt { tour_id, stopp_id } vom Gerät, auf dem die Tour jetzt läuft.
 * Der Kunde ist beliefert, der Beleg liegt noch ungesendet auf dem ausgefallenen Tablet. Der Stopp wird „beliefert“, damit
 * die Bestellung bei Tourende nicht wieder frei wird. Kommt der Beleg später, hängt er sich an denselben Stopp.
 *
 * Defekt getauscht (#734): stopp.tausch { tour_id, stopp_id, getauscht_am, positionen: [{ artikelId, bezeichnung, voll, defekt }],
 * kunde_nr?, kunde_name?, tb_nummer?, unterzeichner?, unterschrift_png? }, ohne Stopp gehört er nur zur Tour. voll = volle Flaschen hingestellt,
 * defekt = defekte mitgenommen, die Mengen sind unabhängig. Eigener Vorgang neben Lieferschein oder Quittung: Das Original
 * bleibt im Ereignis (wie tour.zugeladen), es entsteht kein Beleg und nichts für Lexware. Der Stopp gilt als „beliefert“,
 * auch wenn sonst nichts geliefert wurde. Der Tauschbeleg ist wahlweise: Nummer TB-<Kennung>-<lfd. Nr.> aus einem eigenen
 * Nummernkreis des Geräts, ohne Betrag. Den höchsten Stand bekommt das Fahrer-Gerät als tbStand (/heute, Antwort auf Ereignisse).
 * Reihenfolge beim Ausliefern: Ein Gerät mit Fahrer-App bis 0.14.0 liest „beliefert ohne Beleg“ als „schon erledigt“ und rechnet
 * die Bestellung als geliefert. Darum bekommen zuerst alle Notfall-Handys die App, die tausche kennt, dann die Tablets.
 * /heute nennt je Tour in gebucht auch tausche: [{ id, zeit, stoppId, kennung, tbNummer, positionen }] und je Stopp
 * schonErledigt: true = zuletzt „schon erledigt“ gemeldet (#544) und noch kein Beleg da. Nach einer zweiten Übergabe weiß das
 * neue Gerät so, dass trotz Tausch noch ein Beleg fehlt, und rechnet die Bestellung als geliefert. Ältere Apps lesen das Feld nicht.
 */
const crypto = require('crypto');
const express = require('express');
const { FahrerFehler } = require('../../../services/fahrerKrypto');
const { sicher } = require('./index');
const { zuladungenAnsicht } = require('../../../services/fahrerZuladungen');
const { tauscheAnsicht, TB_NUMMER } = require('../../../services/fahrerTausche');
const { leergewichtFuer } = require('../../../utils/leergewicht');

const MAX_EREIGNISSE = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BELEG_NUMMER = /^(LS|BV)-([A-Z0-9]{2,5})-(\d{4,})$/;
const TYPEN = ['tour.gestartet', 'beleg.erstellt', 'stopp.nicht_angetroffen', 'stopp.schon_erledigt', 'tour.beendet', 'beleg.storniert', 'tour.zugeladen', 'stopp.tausch'];
// Kundenstamm für Fahrer-Geräte (#612): So lange wartet /heute höchstens auf den Shop, danach geht die Antwort ohne Stamm raus.
const KUNDENSTAMM_FRIST_MS = 8000;

/** Ergebnis von p, oder ein Fehler, wenn es länger als ms dauert. p läuft weiter und füllt den Zwischenspeicher. */
function mitFrist(p, ms) {
  let wecker;
  const frist = new Promise((_, nein) => { wecker = setTimeout(() => nein(new Error(`keine Antwort nach ${ms} ms`)), ms); });
  return Promise.race([p, frist]).finally(() => clearTimeout(wecker));
}

/** Kalendertag in Bayern, unabhängig von der Zeitzone des Servers. */
const tagInBerlin = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(ms));

const zahl = (v) => (v == null ? null : Number(v));
/** Text aus dem Ereignis, gekürzt; leer = null. */
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
/** Cent-Betrag aus dem Ereignis: ganze Zahl oder null. */
const cent = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
const id = (v) => (v == null ? null : String(v));
const ganzzahl = (v) => (v != null && v !== '' && Number.isInteger(Number(v)) ? Number(v) : null);

class Abgelehnt extends Error {
  constructor(code, meldung) {
    super(meldung);
    this.code = code;
  }
}
const ablehnen = (code, meldung) => { throw new Abgelehnt(code, meldung); };

function zeitAus(v, feld) {
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) ablehnen('ungueltig', `${feld} fehlt oder ist kein Zeitpunkt`);
  return d;
}

/** Markierung für Ereignisse zu einer Tour, die nicht mehr regulär auf diesem Gerät läuft. */
function markierungFuer(tour, geraetId) {
  if (!tour) return null;
  if (tour.status === 'storniert') return 'tour_storniert';
  if (tour.geraet_id && tour.geraet_id !== geraetId) return 'nach_uebergabe';
  if (tour.status === 'beendet' && tour.beendet_durch === 'buero') return 'nach_buero_ende';
  return null;
}

/**
 * @param {object} deps
 * @param {object} deps.store          Datenzugriff (services/fahrerTouren.js)
 * @param {Function} deps.requireFahrer  Bearer-Middleware aus #541
 * @param {() => Promise<object[]>} [deps.holeKundenstamm]  Lager-Gerät (#516): alle Kunden { id, name, adresse }
 * @param {() => Promise<{ stand: string|null, kunden: object[] }>} [deps.holeKundenstammMitStand]
 *        Fahrer-Tablet und Notfall-Handy (#612): derselbe Stamm mit Stand. Fehlt die Funktion, bekommen sie keinen.
 * @param {number} [deps.kundenstammFristMs]  wie lange /heute auf den Stamm wartet
 * @param {() => Promise<{ versionCode: number, versionName: string, url: string }|null>} [deps.holeNeuesteApp]
 *        neueste hochgeladene Fahrer-App (#666). Fehlt die Funktion, ist das Feld app immer null.
 * @param {() => number} [deps.uhr]    Millisekunden, für Tests
 */
function erstelleTourRouter({ store, requireFahrer, holeKundenstamm = async () => [], holeKundenstammMitStand = null, kundenstammFristMs = KUNDENSTAMM_FRIST_MS, holeNeuesteApp = null, uhr = Date.now }) {
  // ── Fachregeln je Ereignis: liefern { aenderungen, markierung, tourId, stoppId } oder werfen Abgelehnt ──

  async function tourDesFahrers(roh, fahrer) {
    const tourId = ganzzahl(roh);
    if (tourId == null) ablehnen('ungueltig', 'tour_id fehlt');
    const t = await store.tourNachId(tourId);
    if (!t) ablehnen('tour_unbekannt', `Tour ${tourId} gibt es nicht`);
    if (t.employee_id !== fahrer.mitarbeiterId) ablehnen('fremde_tour', 'Tour gehört einem anderen Fahrer');
    return t;
  }

  async function tourGestartet(e, fahrer, zeit) {
    const t = await tourDesFahrers(e.tour_id, fahrer);
    const basis = { tourId: t.id, markierung: null };
    if (t.status === 'freigegeben') {
      return { ...basis, aenderungen: [{ art: 'tourStart', tourId: t.id, geraetId: fahrer.geraetId, zeit }] };
    }
    if (t.status === 'unterwegs' && t.geraet_id === fahrer.geraetId) return { ...basis, aenderungen: [] };
    if (t.status === 'unterwegs') ablehnen('tour_auf_anderem_geraet', `Tour läuft auf Gerät ${t.geraet_kennung || t.geraet_id}`);
    if (t.status === 'entwurf') ablehnen('nicht_freigegeben', 'Tour ist noch nicht freigegeben');
    return ablehnen(`tour_${t.status}`, `Tour ist ${t.status}`);
  }

  async function tourBeendet(e, fahrer, zeit) {
    const t = await tourDesFahrers(e.tour_id, fahrer);
    const basis = { tourId: t.id, markierung: markierungFuer(t, fahrer.geraetId) };
    if (t.status === 'unterwegs' && t.geraet_id === fahrer.geraetId) {
      return { ...basis, aenderungen: [{ art: 'tourEnde', tourId: t.id, geraetId: fahrer.geraetId, zeit }] };
    }
    if (basis.markierung === 'nach_uebergabe') ablehnen('tour_auf_anderem_geraet', `Tour läuft auf Gerät ${t.geraet_kennung || t.geraet_id}`);
    if (t.status === 'beendet' || t.status === 'storniert') return { ...basis, aenderungen: [] };
    return ablehnen('nicht_gestartet', 'Tour wurde noch nicht gestartet');
  }

  /**
   * Ware unterwegs zugeladen (#616): nur buchen, das Original bleibt im Ereignis. Abgelehnt wird nur, was formal
   * nicht stimmt. Nach Tour-Ende oder Übergabe wird wie bei Belegen angenommen und markiert.
   */
  async function tourZugeladen(e, fahrer) {
    const t = await tourDesFahrers(e.tour_id, fahrer);
    if (!Array.isArray(e.positionen) || !e.positionen.length) ablehnen('ungueltig', 'Zuladung ohne Positionen');
    e.positionen.forEach((p, i) => {
      for (const feld of ['zugeladen', 'leergutAb']) {
        const menge = p?.[feld];
        if (menge == null) continue;
        if (typeof menge !== 'number' || !Number.isFinite(menge)) ablehnen('ungueltig', `Position ${i + 1}: Menge ist keine Zahl`);
        if (menge < 0) ablehnen('ungueltig', `Position ${i + 1}: Menge ist negativ`);
      }
    });
    return { tourId: t.id, markierung: markierungFuer(t, fahrer.geraetId), aenderungen: [] };
  }

  /** Tour und Stopp zu einem Stopp-Ereignis ohne Beleg. Nur das Gerät, auf dem die Tour läuft, darf den Stopp ändern. */
  async function stoppDerTour(e, fahrer) {
    const t = await tourDesFahrers(e.tour_id, fahrer);
    const stoppId = ganzzahl(e.stopp_id);
    const s = stoppId != null && (await store.stoppNachId(stoppId));
    if (!s || s.tour_id !== t.id) ablehnen('stopp_unbekannt', 'Stopp gehört nicht zu dieser Tour');
    const markierung = markierungFuer(t, fahrer.geraetId);
    if (markierung === 'nach_uebergabe') ablehnen('tour_auf_anderem_geraet', `Tour läuft auf Gerät ${t.geraet_kennung || t.geraet_id}`);
    return { t, s, markierung };
  }

  async function stoppSchonErledigt(e, fahrer) {
    const { t, s, markierung } = await stoppDerTour(e, fahrer);
    return {
      tourId: t.id, stoppId: s.id, markierung,
      aenderungen: [{ art: 'stoppStatus', stoppId: s.id, status: 'beliefert', nurAus: ['offen', 'nicht_angetroffen'] }],
    };
  }

  async function stoppNichtAngetroffen(e, fahrer) {
    const { t, s, markierung } = await stoppDerTour(e, fahrer);
    // Ein Stopp mit Beleg oder Tausch (#734) bleibt beliefert. Ohne beides war es ein irrtümliches „schon erledigt“ (#544).
    return {
      tourId: t.id, stoppId: s.id, markierung,
      aenderungen: [{ art: 'stoppStatus', stoppId: s.id, status: 'nicht_angetroffen', nurAus: ['offen'], auchOhneBeleg: true }],
    };
  }

  /**
   * Defekte Flaschen getauscht (#734). Wie ein Beleg angenommen, auch nach Tour-Ende oder Übergabe: Der Tausch ist passiert.
   * Abgelehnt wird nur, was formal nicht stimmt oder zu keiner Tour des Fahrers gehört.
   */
  async function stoppTausch(e, fahrer) {
    const t = await tourDesFahrers(e.tour_id, fahrer);
    if (!Array.isArray(e.positionen) || !e.positionen.length) ablehnen('ungueltig', 'Tausch ohne Positionen');
    e.positionen.forEach((p, i) => {
      if (p?.artikelId == null || !String(p.artikelId).trim()) ablehnen('ungueltig', `Position ${i + 1}: Artikel fehlt`);
      for (const feld of ['voll', 'defekt']) {
        if (p[feld] != null && !(Number.isInteger(p[feld]) && p[feld] >= 0)) ablehnen('ungueltig', `Position ${i + 1}: Menge ist keine ganze Zahl ab 0`);
      }
      if (!p.voll && !p.defekt) ablehnen('ungueltig', `Position ${i + 1}: Menge fehlt`);
    });
    if (e.tb_nummer != null) {
      const m = TB_NUMMER.exec(e.tb_nummer);
      if (!m) ablehnen('tb_ungueltig', 'Nummer des Tauschbelegs hat das falsche Format');
      if (m[1] !== fahrer.kennung) ablehnen('ls_fremde_kennung', `Tauschbeleg gehört nicht zu Gerät ${fahrer.kennung}`);
    }
    const stoppId = ganzzahl(e.stopp_id);
    const s = stoppId != null ? await store.stoppNachId(stoppId) : null;
    const stopp = s && s.tour_id === t.id ? s : null; // sonst wie beim Beleg: gilt für die Tour, ohne Stopp
    return {
      tourId: t.id, stoppId: stopp ? stopp.id : null, markierung: markierungFuer(t, fahrer.geraetId),
      // Ein stornierter Stopp bleibt storniert: Der Tausch sagt nichts darüber, ob dessen Bestellung geladen war.
      aenderungen: stopp ? [{ art: 'stoppStatus', stoppId: stopp.id, status: 'beliefert', nurAus: ['offen', 'nicht_angetroffen'] }] : [],
    };
  }

  function positionenAus(liste) {
    if (!Array.isArray(liste) || !liste.length) ablehnen('ungueltig', 'Beleg ohne Positionen');
    return liste.map((p, i) => {
      const bezeichnung = typeof p?.bezeichnung === 'string' ? p.bezeichnung.trim().slice(0, 160) : '';
      if (!bezeichnung) ablehnen('ungueltig', `Position ${i + 1}: Bezeichnung fehlt`);
      const werte = { soll: p.soll == null ? null : Number(p.soll), geliefert: Number(p.geliefert || 0), leergut: Number(p.leergut || 0) };
      if (Object.values(werte).some((w) => w != null && !Number.isFinite(w))) ablehnen('ungueltig', `Position ${i + 1}: Menge ist keine Zahl`);
      // Barverkauf (#516): Listenpreis je Stück und MwSt.-Satz, wie die App sie abgerechnet hat.
      return { artikelNr: p.artikelId == null ? null : String(p.artikelId), bezeichnung, ...werte, preisNettoCent: cent(p.preisNettoCent), mwstSatz: cent(p.mwstSatz) == null ? null : Number(p.mwstSatz) };
    });
  }

  /** Belege werden angenommen, sobald sie formal stimmen – egal, wie es um Tour und Stopp steht. */
  async function belegErstellt(e, fahrer, zeit) {
    const m = BELEG_NUMMER.exec(e.ls_nummer || '');
    if (!m) ablehnen('ls_ungueltig', 'Belegnummer fehlt oder hat das falsche Format');
    const [, art, kennung, laufend] = m;
    if (kennung !== fahrer.kennung) ablehnen('ls_fremde_kennung', `Belegnummer gehört nicht zu Gerät ${fahrer.kennung}`);
    const lager = fahrer.rolle === 'lager';
    // Quittung von der Tour (#558): BV auch vom Fahrer-Gerät, aber nur mit Tour. Ohne Tour verkauft nur das Lager bar.
    if (art === 'BV' && !lager && e.tour_id == null) ablehnen('bv_nur_lager', 'Barverkauf ohne Tour gibt es nur am Lager-Gerät');
    const positionen = positionenAus(e.positionen);
    const erstellt = new Date(e.erstellt_am);
    const erstelltAm = e.erstellt_am && !Number.isNaN(erstellt.getTime()) ? erstellt : zeit;

    const tourId = ganzzahl(e.tour_id);
    const t = tourId != null ? await store.tourNachId(tourId) : null;
    const stoppId = ganzzahl(e.stopp_id);
    const s = t && stoppId != null ? await store.stoppNachId(stoppId) : null;
    const stopp = s && s.tour_id === t.id ? s : null;

    let markierung = markierungFuer(t, fahrer.geraetId);
    if (!t) markierung = e.tour_id == null ? 'ohne_tour' : 'tour_unbekannt';
    else if (!markierung && t.employee_id !== fahrer.mitarbeiterId) markierung = 'fremde_tour';

    const summen = art === 'BV' && e.summen && typeof e.summen === 'object' ? e.summen : null;
    // Neuer Beleg ohne Bestellung (#646): nur vom Tour-Gerät und nur ohne Stopp. Mit Stopp gilt der Kunde des Stopps.
    const manuell = !lager && !stopp && e.manuell === true;
    const aenderungen = [{
      art: 'beleg',
      beleg: {
        lsNummer: e.ls_nummer, belegart: art, geraetId: fahrer.geraetId, employeeId: fahrer.mitarbeiterId,
        tourId: t ? t.id : null, stoppId: stopp ? stopp.id : null,
        // Am Lager und beim Beleg ohne Bestellung kommt der Kunde aus der Kundensuche der App (bei BV wahlweise),
        // sonst aus dem Stopp. Name und Adresse nur ohne Bestellung: Am Stopp stehen sie schon, am Lager reicht die Nummer.
        kundeNr: stopp ? stopp.kunde_nr : (lager || manuell) && e.kunde_nr != null ? text(String(e.kunde_nr), 20) : null,
        manuell, kundeName: manuell ? text(e.kunde_name, 160) : null, kundeAdresse: manuell ? text(e.kunde_adresse, 255) : null,
        erstelltAm, unterzeichner: typeof e.unterzeichner === 'string' ? e.unterzeichner.slice(0, 120) : null,
        unterschriftPng: typeof e.unterschrift_png === 'string' ? e.unterschrift_png : null, markierung,
        verkaeufer: lager ? text(e.verkaeufer, 60) : null, zahlart: art === 'BV' ? 'bar' : null,
        summeNettoCent: summen ? cent(summen.nettoCent) : null, summeBruttoCent: summen ? cent(summen.bruttoCent) : null,
      },
      positionen,
    }];
    // Storno gilt nur für Stopps ohne Beleg: Ein Beleg macht den Stopp immer zu „beliefert“.
    if (stopp) aenderungen.push({ art: 'stoppStatus', stoppId: stopp.id, status: 'beliefert', nurAus: ['offen', 'nicht_angetroffen', 'storniert'] });
    aenderungen.push({ art: art === 'BV' ? 'bvStand' : 'lsStand', geraetId: fahrer.geraetId, stand: Number(laufend) });
    return { tourId: t ? t.id : null, stoppId: stopp ? stopp.id : null, markierung, aenderungen };
  }

  /**
   * Storno eines Barverkaufs (#516, Konzept 11.7): nur BV, nur vom Gerät, das ihn erstellt hat, nur einmal und nur am
   * Kalendertag des Verkaufs (deutsche Zeit, Gerätezeiten). Die Sonder-PIN hat die App geprüft. Der Beleg bleibt bestehen.
   */
  async function belegStorniert(e, fahrer, zeit) {
    if (fahrer.rolle !== 'lager') ablehnen('bv_nur_lager', 'Stornieren gibt es nur am Lager-Gerät');
    const m = BELEG_NUMMER.exec(e.ls_nummer || '');
    if (!m || m[1] !== 'BV') ablehnen('ls_ungueltig', 'Nur ein Barverkauf (BV-…) lässt sich stornieren');
    const b = await store.belegNachNummer(e.ls_nummer);
    if (!b) ablehnen('beleg_unbekannt', `Barverkauf ${e.ls_nummer} ist im Portal nicht bekannt`);
    if (b.geraet_id !== fahrer.geraetId) ablehnen('ls_fremde_kennung', 'Barverkauf stammt von einem anderen Gerät');
    if (b.storniert_am) ablehnen('schon_storniert', 'Barverkauf ist schon storniert');
    const grund = text(e.grund, 200);
    if (!grund) ablehnen('ungueltig', 'Grund fehlt');
    const storniertAm = e.storniert_am ? zeitAus(e.storniert_am, 'storniert_am') : zeit;
    if (tagInBerlin(storniertAm.getTime()) !== tagInBerlin(new Date(b.erstellt_am).getTime())) {
      ablehnen('storno_zu_spaet', 'Stornieren geht nur am Tag des Verkaufs');
    }
    return {
      tourId: null, stoppId: null, markierung: null,
      aenderungen: [{ art: 'storno', lsNummer: b.ls_nummer, storniertAm, grund, verkaeufer: text(e.verkaeufer, 60) }],
    };
  }

  const REGELN = {
    'tour.gestartet': tourGestartet,
    'tour.beendet': tourBeendet,
    'tour.zugeladen': tourZugeladen,
    'stopp.nicht_angetroffen': stoppNichtAngetroffen,
    'stopp.schon_erledigt': stoppSchonErledigt,
    'stopp.tausch': stoppTausch,
    'beleg.erstellt': belegErstellt,
    'beleg.storniert': belegStorniert,
  };

  /** Ein Ereignis bewerten und buchen. Gibt den Eintrag für die Antwort zurück. */
  async function verarbeite(e, fahrer, jetzt) {
    if (await store.ereignisStatus(e.id) === 'ok') return { id: e.id, status: 'doppelt' };

    const ereignis = {
      uuid: e.id, geraetId: fahrer.geraetId, employeeId: fahrer.mitarbeiterId, typ: String(e.typ || '').slice(0, 40),
      lfd: ganzzahl(e.lfd), geraetZeit: null, tourId: ganzzahl(e.tour_id), stoppId: ganzzahl(e.stopp_id),
      status: 'ok', fehlerCode: null, fehlerText: null, markierung: null, payload: JSON.stringify(e), eingegangenAm: jetzt,
    };
    const fehler = async (code, meldung) => {
      const r = await store.bucheEreignis({ ereignis: { ...ereignis, status: 'fehler', fehlerCode: code, fehlerText: String(meldung).slice(0, 255) } });
      return r === 'doppelt' ? { id: e.id, status: 'doppelt' } : { id: e.id, status: 'fehler', code, meldung };
    };

    let ergebnis;
    try {
      if (!TYPEN.includes(e.typ)) ablehnen('typ_unbekannt', `Unbekannter Ereignistyp ${e.typ}`);
      if (e.geraet !== fahrer.kennung) ablehnen('falsches_geraet', `Ereignis stammt von ${e.geraet}, angemeldet ist ${fahrer.kennung}`);
      if (ereignis.lfd == null || ereignis.lfd < 1) ablehnen('ungueltig', 'lfd fehlt');
      ereignis.geraetZeit = zeitAus(e.zeit, 'zeit');
      ergebnis = await REGELN[e.typ](e, fahrer, ereignis.geraetZeit);
    } catch (err) {
      if (err instanceof Abgelehnt) return fehler(err.code, err.message);
      throw err;
    }

    try {
      const r = await store.bucheEreignis({
        ereignis: { ...ereignis, tourId: ergebnis.tourId ?? ereignis.tourId, stoppId: ergebnis.stoppId ?? ereignis.stoppId, markierung: ergebnis.markierung },
        aenderungen: ergebnis.aenderungen,
      });
      if (r === 'doppelt') return { id: e.id, status: 'doppelt' };
    } catch (err) {
      if (err instanceof FahrerFehler && err.code === 'ls_doppelt') return fehler(err.code, err.message);
      throw err;
    }
    return ergebnis.markierung ? { id: e.id, status: 'ok', markierung: ergebnis.markierung } : { id: e.id, status: 'ok' };
  }

  /**
   * Tagesdaten für ein Lager-Gerät (#516, Konzept 11.4): keine Touren, alle aktiven Artikel, der ganze Kundenstamm
   * (#612) und die Sonder-PIN fürs Storno nur als Hash. Ist der Shop nicht erreichbar, schlägt der Abruf fehl:
   * Die App behält dann ihren alten Stand, statt mit leerer Kundenliste weiterzumachen.
   */
  async function heuteLager(fahrer, jetztMs, datum, standDesGeraets) {
    const [artikel, staende, kundenRoh, pin] = await Promise.all([
      store.artikel([]), store.staende(fahrer.geraetId), holeKundenstamm(), store.einstellung('storno_pin'),
    ]);
    return {
      datum,
      stand: new Date(jetztMs).toISOString(),
      geraet: { kennung: fahrer.kennung, lsStand: staende.lsStand, bvStand: staende.bvStand },
      touren: [],
      kunden: kundenRoh.map((k) => ({ id: String(k.id), name: k.name, adresse: k.adresse || null, hinweise: null })),
      ...artikelFelder(artikel, standDesGeraets),
      andereGeraete: [],
      stornoPin: pinFuerApp(pin),
      app: await neuesteApp(),
    };
  }

  /**
   * Kundenstamm für Fahrer-Tablet und Notfall-Handy (#612, Konzept #513 Abschnitt 10, Schritt 17): undefined = Feld
   * weglassen, das Gerät behält seinen Stamm. Das gilt, wenn das Gerät schon diesen Stand hat, und bei jedem Fehler
   * (Shop nicht erreichbar oder zu langsam). „Barzahler“ (#660) kommt aus dem Kundenstamm; fehlt es dort: null.
   */
  async function kundenstammFuerGeraet(fahrer, standDesGeraets) {
    if (!holeKundenstammMitStand) return undefined;
    try {
      const { stand, kunden } = await mitFrist(holeKundenstammMitStand(), kundenstammFristMs);
      if (stand && standDesGeraets === stand) return undefined;
      return { stand: stand || null, kunden: kunden.map((k) => ({ id: String(k.id), name: k.name, adresse: k.adresse || null, barzahler: typeof k.barzahler === 'boolean' ? k.barzahler : null, aktiv: true })) };
    } catch (err) {
      console.error(`[Fahrer] ${fahrer.kennung}: Kundenstamm nicht geliefert (${err.message})`);
      return undefined;
    }
  }

  /**
   * Neueste Fahrer-App zum Herunterladen (#666): { versionCode, versionName, url } oder null. Ein Fehler beim Lesen
   * lässt den Abruf nicht scheitern, dann eben null (die App zeigt keinen Hinweis).
   */
  async function neuesteApp() {
    if (!holeNeuesteApp) return null;
    try {
      return (await holeNeuesteApp()) || null;
    } catch (err) {
      console.error(`[Fahrer] neueste App nicht gelesen (${err.message})`);
      return null;
    }
  }

  /**
   * Stand der Tauschbelege (#734) fürs Fahrer-Gerät. Am Lager wird nicht getauscht, dort fehlt das Feld. Es fehlt auch,
   * wenn das Lesen scheitert: Touren und Belege hängen nie daran, die App behält dann ihren eigenen Stand.
   */
  async function tbStandFuer(fahrer) {
    if (fahrer.rolle === 'lager') return {};
    try {
      return { tbStand: await store.tbStand(fahrer.geraetId) };
    } catch (err) {
      console.error(`[Fahrer] ${fahrer.kennung}: Stand der Tauschbelege nicht gelesen (${err.message})`);
      return {};
    }
  }

  const router = express.Router();

  router.post('/ereignisse', requireFahrer, sicher(async (req, res) => {
    const liste = req.body?.ereignisse;
    if (!Array.isArray(liste)) throw new FahrerFehler(400, 'ungueltig', 'ereignisse fehlt');
    if (liste.length > MAX_EREIGNISSE) throw new FahrerFehler(413, 'zu_viele', `Höchstens ${MAX_EREIGNISSE} Ereignisse pro Aufruf`);
    const jetzt = new Date(uhr());

    // Ohne gültige UUID gibt es nichts zu buchen und nichts zu bestätigen: nur melden.
    const gueltig = [];
    const ergebnisse = new Array(liste.length);
    liste.forEach((e, i) => {
      if (e && typeof e === 'object' && typeof e.id === 'string' && UUID.test(e.id)) gueltig.push({ e, i });
      else ergebnisse[i] = { id: e?.id ?? null, status: 'fehler', code: 'ungueltig', meldung: 'Ereignis ohne gültige UUID' };
    });
    // Der Reihe nach (laufende Nummer pro Gerät): Ein Beleg geht nie vor dem Start seiner Tour.
    gueltig.sort((a, b) => (ganzzahl(a.e.lfd) ?? 0) - (ganzzahl(b.e.lfd) ?? 0) || a.i - b.i);
    for (const { e, i } of gueltig) ergebnisse[i] = await verarbeite(e, req.fahrer, jetzt);

    const n = ergebnisse.reduce((z, r) => ({ ...z, [r.status]: (z[r.status] || 0) + 1 }), {});
    console.log(`[Fahrer] ${req.fahrer.kennung}: ${liste.length} Ereignisse (${Object.entries(n).map(([k, v]) => `${v} ${k}`).join(', ')})`);
    const staende = await store.staende(req.fahrer.geraetId);
    res.json({ ergebnisse, lsStand: staende.lsStand, bvStand: staende.bvStand, ...(await tbStandFuer(req.fahrer)) });
  }));

  router.get('/heute', requireFahrer, sicher(async (req, res) => {
    const jetztMs = uhr();
    const datum = tagInBerlin(jetztMs);
    const artikelStandDesGeraets = typeof req.query.artikelStand === 'string' ? req.query.artikelStand : null;
    if (req.fahrer.rolle === 'lager') return res.json(await heuteLager(req.fahrer, jetztMs, datum, artikelStandDesGeraets));
    const alle = await store.ladbareTouren(req.fahrer.mitarbeiterId, datum);
    // Läuft eine Tour schon auf einem anderen Gerät, lädt dieses Gerät sie erst nach der Übernahme (#544).
    const touren = alle.filter((t) => !t.geraet_id || t.geraet_id === req.fahrer.geraetId);
    const andere = alle.filter((t) => t.geraet_id && t.geraet_id !== req.fahrer.geraetId);

    const alleStopps = await store.stoppsZuTouren(alle.map((t) => t.id));
    const stopps = alleStopps.filter((s) => touren.some((t) => t.id === s.tour_id));
    const gebucht = await store.gebuchtZuTouren(touren.map((t) => t.id));
    const uebergaben = await store.uebergabenZuTouren(touren.filter((t) => t.uebergeben_am).map((t) => t.id));
    const positionen = await store.positionenZuStopps(stopps.map((s) => s.id));
    const standDesGeraets = typeof req.query.kundenstammStand === 'string' ? req.query.kundenstammStand : null;
    const [artikel, staende, kundenstamm, app] = await Promise.all([
      store.artikel(positionen.map((p) => p.artikel_nr)),
      store.staende(req.fahrer.geraetId),
      kundenstammFuerGeraet(req.fahrer, standDesGeraets),
      neuesteApp(),
    ]);

    const kunden = new Map();
    for (const s of stopps) {
      if (!kunden.has(s.kunde_nr)) kunden.set(s.kunde_nr, { id: s.kunde_nr, name: s.kunde_name, adresse: s.kunde_adresse || null, hinweise: s.hinweise || null });
    }

    res.json({
      datum,
      stand: new Date(jetztMs).toISOString(),
      // bvStand auch fürs Fahrer-Gerät (#558): Ein neu installiertes Tablet vergäbe sonst BV-Nummern doppelt.
      geraet: { kennung: req.fahrer.kennung, lsStand: staende.lsStand, bvStand: staende.bvStand, ...(await tbStandFuer(req.fahrer)) },
      touren: touren.map((t) => ({
        id: id(t.id), name: t.bezeichnung, datum: t.datum, fahrer: t.fahrer_name || null, fahrzeug: t.fahrzeug || null,
        status: t.status, version: id(t.version),
        ladebasis: ladebasisFuerApp(t),
        gebucht: gebuchtFuerApp(gebucht, t.id),
        uebernommen: uebernommenFuerApp(t, uebergaben),
        stopps: stopps.filter((s) => s.tour_id === t.id).map((s) => ({
          id: id(s.id), reihenfolge: s.reihenfolge, auftragId: s.auftrag_ref || null, kundeId: s.kunde_nr,
          lieferzeit: s.lieferzeit || null, status: s.status, schonErledigt: !!Number(s.schon_erledigt),
          positionen: positionen.filter((p) => p.stopp_id === s.id).map((p) => ({ id: id(p.id), artikelId: p.artikel_nr, sollMenge: zahl(p.soll_menge), sollLeergut: zahl(p.soll_leergut) })),
        })),
      })),
      kunden: [...kunden.values()],
      kundenstamm, // undefined fällt aus dem JSON: Das Gerät behält dann seinen Stamm (#612)
      ...artikelFelder(artikel, artikelStandDesGeraets),
      andereGeraete: andere.map((t) => {
        const seine = alleStopps.filter((s) => s.tour_id === t.id && s.status !== 'storniert');
        return {
          tourId: id(t.id), name: t.bezeichnung, kennung: t.geraet_kennung || null, letzterKontakt: isoZeit(t.geraet_gesehen),
          stopps: seine.length, erledigt: seine.filter((s) => s.status !== 'offen').length,
        };
      }),
      app,
    });
  }));

  /** Tour des angemeldeten Fahrers für die Routen unter /tour/:id. Eine fremde Tour gibt es für ihn nicht. */
  async function eigeneTour(req) {
    const tourId = ganzzahl(req.params.id);
    const t = req.fahrer.rolle === 'lager' || tourId == null ? null : await store.tourNachId(tourId);
    if (!t || t.employee_id !== req.fahrer.mitarbeiterId) throw new FahrerFehler(404, 'tour_nicht_gefunden', 'Tour nicht gefunden');
    return t;
  }

  // Für ein wiederbelebtes Tablet (#544): Es fragt beim Start und bei neuem Netz, ob seine laufende Tour noch ihm gehört.
  router.get('/tour/:id/geraet', requireFahrer, sicher(async (req, res) => {
    const t = await eigeneTour(req);
    res.json({ tourId: id(t.id), status: t.status, hier: !t.geraet_id || t.geraet_id === req.fahrer.geraetId, kennung: t.geraet_kennung || null });
  }));

  /**
   * Tour übernehmen (#544, Konzept 6.1): Der Fahrer meldet sich auf dem Notfall-Handy an und holt seine laufende Tour dorthin.
   * Mehrfach aufrufbar: Kam die Antwort beim ersten Mal nicht an, ist die Tour schon hier und der Aufruf gelingt wieder.
   */
  router.post('/tour/:id/uebernehmen', requireFahrer, sicher(async (req, res) => {
    const jetztMs = uhr();
    const t = await eigeneTour(req);
    if (t.status !== 'unterwegs') {
      if (t.status === 'freigegeben') throw new FahrerFehler(409, 'nicht_gestartet', 'Die Tour ist noch nicht gestartet, „Touren neu laden“ reicht');
      throw new FahrerFehler(409, 'status_unpassend', `Die Tour ist „${t.status}“ und lässt sich nicht übernehmen`);
    }
    if (t.datum !== tagInBerlin(jetztMs)) throw new FahrerFehler(409, 'nicht_heute', 'Nur eine Tour von heute lässt sich übernehmen');
    if (t.geraet_id === req.fahrer.geraetId) {
      return res.json({ tourId: id(t.id), von: t.uebergeben_von_kennung || null, letzterKontakt: isoZeit(t.uebergeben_von_gesehen) });
    }
    const umgesetzt = await store.setzeGeraet({
      tourId: t.id, vonGeraetId: t.geraet_id, nachGeraetId: req.fahrer.geraetId, jetzt: new Date(jetztMs),
      von: t.fahrer_name || null, grund: `${t.geraet_kennung || '?'} → ${req.fahrer.kennung} (Fahrer)`,
    });
    if (!umgesetzt) throw new FahrerFehler(409, 'tour_geaendert', 'Die Tour hat sich inzwischen geändert, bitte „Touren neu laden“');
    console.log(`[Fahrer] Tour ${t.id} übernommen: ${t.geraet_kennung || '?'} → ${req.fahrer.kennung}`);
    res.json({ tourId: id(t.id), von: t.geraet_kennung || null, letzterKontakt: isoZeit(t.geraet_gesehen) });
  }));

  return router;
}

const isoZeit = (v) => (v ? new Date(v).toISOString() : null);

/**
 * Von welchen Geräten eine Tour kam (#544). Nach mehreren Übergaben (T1 → HSEPP → T2) können Belege auf jedem früheren
 * Gerät liegen: alle nennen, dazu den ältesten letzten Kontakt, denn ab da können Belege fehlen.
 */
function uebernommenFuerApp(t, uebergaben) {
  if (!t.uebergeben_am) return null;
  const andere = uebergaben.filter((u) => u.tour_id === t.id && u.geraet_id !== t.geraet_id);
  const kontakte = andere.map((u) => u.zuletzt_gesehen).filter(Boolean).map((z) => new Date(z).getTime());
  return {
    von: andere.map((u) => u.kennung).join(', ') || t.uebergeben_von_kennung || null, am: isoZeit(t.uebergeben_am),
    letzterKontakt: kontakte.length ? new Date(Math.min(...kontakte)).toISOString() : isoZeit(t.uebergeben_von_gesehen),
  };
}

/** Gebuchte Belege, Zuladungen und Tausche (#734) einer Tour für die App (#544). Die App lässt weg, was sie selbst gespeichert hat. */
function gebuchtFuerApp({ belege, zuladungen, tausche }, tourId) {
  return {
    belege: belege.filter((b) => b.tour_id === tourId).map((b) => ({
      lsNummer: b.ls_nummer, stoppId: id(b.stopp_id), kennung: b.kennung || null,
      positionen: b.positionen.map((p) => ({ artikelId: p.artikel_nr || null, bezeichnung: p.bezeichnung, geliefert: Number(p.geliefert) || 0, leergut: Number(p.leergut) || 0 })),
    })),
    zuladungen: zuladungenAnsicht(zuladungen.filter((z) => z.tour_id === tourId)).zuladungen.map((z) => ({
      id: z.id, zeit: z.zeit,
      positionen: z.positionen.map((p) => ({ artikelId: p.artikelNr, bezeichnung: p.bezeichnung, zugeladen: p.zugeladen, leergutAb: p.leergutAb })),
    })),
    tausche: tauscheAnsicht(tausche.filter((x) => x.tour_id === tourId)).tausche.map((x) => ({
      id: x.id, zeit: x.zeit, stoppId: id(x.stoppId), kennung: x.geraet, tbNummer: x.tbNummer,
      positionen: x.positionen.map((p) => ({ artikelId: p.artikelNr, bezeichnung: p.bezeichnung, voll: p.voll, defekt: p.defekt })),
    })),
  };
}

/** Sonder-PIN (#516) für die App: nur Verfahren, Runden, Salz und Hash. null = noch keine PIN erzeugt. */
function pinFuerApp(roh) {
  if (!roh) return null;
  try {
    const p = typeof roh === 'string' ? JSON.parse(roh) : roh;
    return p && p.hash ? { verfahren: p.verfahren, runden: p.runden, salz: p.salz, hash: p.hash } : null;
  } catch {
    return null;
  }
}

/** Ladebasis der Tour für die Kopfzeile des Beförderungspapiers (#514); null, wenn keine zugeordnet ist. */
const ladebasisFuerApp = (t) => (t.ladebasis_name ? { name: t.ladebasis_name, adresse: t.ladebasis_adresse || null } : null);

/** „UN 1965 · Klasse 2.1“ für Anzeige und Ladeliste; leer, wenn der Artikel kein Gefahrgut ist. */
function druckText(a) {
  const teile = [];
  if (a.un_nr) teile.push(`UN ${a.un_nr}`);
  if (a.gefahrklasse) teile.push(`Klasse ${a.gefahrklasse}`);
  return teile.join(' · ');
}

/** flasche: sucht die Pfand- oder Nutzungsflasche einer Füllung, für deren Leergewicht (utils/leergewicht.js). */
function artikelFuerApp(a, flasche = () => undefined) {
  return {
    id: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ || null, aktiv: a.aktiv == null ? true : Boolean(a.aktiv),
    gasart: a.gasart || null, kategorie: a.kategorie || null, faktor: zahl(a.kg_fuellung), druckText: druckText(a),
    unNr: a.un_nr || null, gefahrklasse: a.gefahrklasse || null, ggvsFaktor: zahl(a.ggvs_faktor), befoerderungskategorie: zahl(a.befoerderungskategorie),
    adrBezeichnung: a.bezadr || null,
    fuellgewichtKg: zahl(a.fuellgewicht_kg), fuellmenge: zahl(a.fuellmenge), fuellmengeEinheit: a.fuellmenge_einheit || null,
    inhaltL: a.fuellmenge_einheit === 'l' ? zahl(a.fuellmenge) : null,
    preisNettoCent: zahl(a.preis_netto_cent), mwstSatz: zahl(a.mwst_satz), pfandArtikelId: a.pfand_artikel_nr || null,
    kaufflascheArtikelId: a.kaufflasche_artikel_nr || null,
    leergewichtKg: leergewichtFuer(a, flasche), // Füllung: das ihrer Flasche
  };
}

/**
 * Stand des Artikelstamms (#626): Prüfsumme über die Liste, so wie sie ans Gerät geht. Sie ändert sich mit jedem
 * ausgelieferten Feld (auch leergewichtKg, #572) und wenn ein Artikel inaktiv gesetzt oder gelöscht wird und darum
 * aus der Liste fällt. Ein Zeitstempel (jüngstes geaendert_am) merkt Letzteres nicht.
 * Für die App ist der Stand nur eine Zeichenkette, sie vergleicht ihn auf Gleichheit.
 */
function artikelStand(liste) {
  if (!liste.length) return null;
  return 'a1-' + crypto.createHash('sha256').update(JSON.stringify(liste)).digest('hex').slice(0, 24);
}

/**
 * Felder artikelStand und artikel für /heute (#626). Hat das Gerät schon diesen Stand, fehlt artikel ganz: Das Gerät
 * behält dann seinen Stamm. Eine leere Liste würde ihn leeren, darum nie [] statt Weglassen. artikelStand geht immer mit.
 */
function artikelFelder(zeilen, standDesGeraets) {
  const nachNr = new Map(zeilen.map((a) => [a.artikel_nr, a]));
  const liste = zeilen.map((a) => artikelFuerApp(a, (nr) => nachNr.get(nr)));
  const stand = artikelStand(liste);
  if (stand && standDesGeraets === stand) return { artikelStand: stand };
  return { artikelStand: stand, artikel: liste };
}

module.exports = { erstelleTourRouter, artikelFuerApp, artikelStand, artikelFelder, tagInBerlin, pinFuerApp, MAX_EREIGNISSE };
