/**
 * Bestellung geändert oder storniert, während sie schon in einer Tour steckt.
 *
 * Beim Einplanen wird die Bestellung in den Stopp kopiert. Ohne diesen Abgleich fuhr die Tour mit den alten Mengen und
 * Hinweisen weiter, und auch Ladeliste, Reservierung und Ladung im Lager rechneten mit dem alten Stand.
 *
 *   Tour im Entwurf      Stopp wird angepasst, bei Storno entfernt
 *   Tour freigegeben     Stopp wird angepasst, bei Storno als „storniert“ markiert; das Tablet muss neu laden
 *   Tour läuft/beendet   Stopp bleibt, wie er geladen wurde (Ladung und Belege rechnen damit); das Büro bekommt einen Hinweis
 *
 *   Beleg vom PC (#724)  bleibt, wie er ist; das Büro bekommt einen Hinweis
 *
 * Die Bestellung selbst ist zu diesem Zeitpunkt schon gespeichert. Ein Fehler hier macht das Speichern nicht rückgängig,
 * er kommt als Hinweis zurück: { status, achtung, text, aenderungen }.
 */
const plan = require('./fahrerPlanung');
const { FahrerFehler } = require('./fahrerKrypto');

const PLANBAR = ['entwurf', 'freigegeben'];
const datumDe = (iso) => String(iso || '').split('-').reverse().join('.');
const tourName = (s) => `Tour „${s.bezeichnung}“ vom ${datumDe(s.datum)}`;
const NEU_LADEN = 'Sie ist schon freigegeben: Hat der Fahrer sie schon auf dem Tablet, dort „Touren neu laden“ tippen. Einen A4-Ausdruck bitte neu drucken.';

/**
 * @param {object} deps
 * @param {object} deps.store  Datenzugriff (services/fahrerTourPlanung.js)
 * @param {(id: string) => Promise<object|null>} deps.holeBestellung  eine Bestellung aus der Shop-API
 * @param {(id: string) => Promise<object|null>} [deps.holeKunde]     Kundenzeile aus der Shop-API, für die Hauptadresse
 * @param {() => number} [deps.uhr]
 */
function erstelleBestellAbgleich({ store, holeBestellung, holeKunde = async () => null, uhr = Date.now }) {
  const gesperrt = (s) => s.status !== 'offen' || !PLANBAR.includes(s.tour_status);
  const eintrag = (s, aenderungen, von) => ({ von, am: new Date(uhr()), grund: `${s.kunde_name}: ${aenderungen.join('; ')}`.slice(0, 500) });

  function zuSpaet(s, was) {
    if (s.nurTausch) { // #734: erledigt, aber nichts geliefert
      const text = `Die ${tourName(s)} hat bei diesem Kunden nur defekte Flaschen getauscht, die Bestellung ist nicht ausgeliefert.${s.tour_status === 'beendet' ? '' : ` ${was} kommt nicht mehr beim Fahrer an: bitte anrufen.`}`;
      return { status: 'nicht_uebernommen', achtung: true, text };
    }
    const text = s.status === 'beliefert' || s.tour_status === 'beendet'
      ? `Die ${tourName(s)} hat die Bestellung schon ausgeliefert. Stopp und Lieferschein bleiben unverändert.`
      : `Die ${tourName(s)} ist schon unterwegs. ${was} kommt nicht mehr beim Fahrer an: bitte anrufen.`;
    return { status: 'nicht_uebernommen', achtung: true, text };
  }

  /** Buchen; ist die Tour inzwischen losgefahren, kommt der Hinweis statt eines Fehlers. */
  async function buche(s, was, fn, fertig) {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof FahrerFehler)) throw err;
      const jetzt = err.code === 'tour_gesperrt' ? await store.stoppZuBestellung(s.bestell_id) : null;
      if (jetzt && gesperrt(jetzt)) return zuSpaet(jetzt, was);
      return { status: 'nicht_uebernommen', achtung: true, text: `Die ${tourName(s)} ist nicht angepasst: ${err.message}` };
    }
    return fertig;
  }

  async function pcBelegHinweis(bestellId) {
    const nummer = await store.pcBelegZuBestellung(bestellId);
    return nummer ? { status: 'nicht_uebernommen', achtung: true, text: `Zu dieser Bestellung gibt es schon den Beleg ${nummer}. Er bleibt unverändert: bei Bedarf unter Belege korrigieren oder stornieren.` } : null;
  }

  /** Vor dem Speichern: Steckt die Bestellung in einer Tour oder hat sie einen Beleg vom PC, ihren alten Stand merken. Sonst null. */
  async function vorher(bestellId) {
    return (await store.stoppZuBestellung(bestellId)) || (await store.pcBelegZuBestellung(bestellId)) ? { bestellung: await holeBestellung(bestellId) } : null;
  }

  /** Nach dem Speichern. alt: Ergebnis von vorher(). null = nichts zu tun. */
  async function nachAenderung(bestellId, alt, { von = null } = {}) {
    if (!alt) return null;
    const s = await store.stoppZuBestellung(bestellId);
    if (!s) return pcBelegHinweis(bestellId);
    let neu = await holeBestellung(bestellId);
    if (!neu) return null;
    // Umgestellt auf die Hauptadresse: Die steht nur am Kunden. Ist er nicht abrufbar, bleibt die Adresse im Stopp stehen.
    const umgestellt = String(alt.bestellung?.delivery_address_id || '') !== String(neu.delivery_address_id || '');
    let adresseUnklar = false;
    if (umgestellt && !neu.delivery_strasse) {
      const kunde = neu.customer_id ? await holeKunde(neu.customer_id).catch(() => null) : null;
      if (kunde) neu = { ...neu, kunde }; else adresseUnklar = true;
    }
    let r;
    try {
      r = plan.stoppNachAenderung(s, alt.bestellung, neu);
    } catch (err) {
      if (!(err instanceof FahrerFehler)) throw err;
      return { status: 'nicht_uebernommen', achtung: true, text: `Die ${tourName(s)} ist nicht angepasst: ${err.message}` };
    }
    if (adresseUnklar) {
      r.werte.kundeAdresse = s.kunde_adresse;
      r.aenderungen = r.aenderungen.filter((t) => !t.startsWith('Adresse'));
    }
    if (!r.aenderungen.length && !adresseUnklar) return null;
    if (gesperrt(s)) return zuSpaet(s, 'Die Änderung');
    const adressText = adresseUnklar ? ' Die Adresse im Stopp bitte prüfen, die Hauptadresse des Kunden war nicht abrufbar.' : '';
    if (!r.aenderungen.length) return { status: 'uebernommen', achtung: true, text: adressText.trim(), aenderungen: [] };
    return uebernimm(s, r, von, adressText);
  }

  async function uebernimm(s, { werte, aenderungen }, von, zusatz = '') {
    const fehlen = await store.unbekannteArtikel([...new Set(werte.positionen.map((p) => p.artikelNr))]);
    if (fehlen.length) return { status: 'nicht_uebernommen', achtung: true, text: `Die ${tourName(s)} ist nicht angepasst: Artikel nicht im Stamm: ${fehlen.join(', ')}` };
    const frei = s.tour_status === 'freigegeben';
    return buche(s, 'Die Änderung', () => store.uebernimmBestellung(s.tour_id, s.id, werte, eintrag(s, aenderungen, von)),
      { status: 'uebernommen', achtung: frei || !!zusatz, text: `${tourName(s)} ist angepasst.${frei ? ` ${NEU_LADEN}` : ''}${zusatz}`, aenderungen });
  }

  /** Nach dem Storno der Bestellung. null = in keiner Tour und ohne Beleg vom PC. */
  async function nachStorno(bestellId, { von = null } = {}) {
    const s = await store.stoppZuBestellung(bestellId);
    if (!s) return pcBelegHinweis(bestellId);
    if (gesperrt(s)) return zuSpaet(s, 'Der Storno');
    const frei = s.tour_status === 'freigegeben';
    return buche(s, 'Der Storno', () => store.storniereStopp(s.tour_id, s.id, eintrag(s, ['Bestellung storniert'], von)),
      { status: 'storniert', achtung: frei, text: frei ? `Der Stopp in der ${tourName(s)} ist storniert. ${NEU_LADEN}` : `Aus der ${tourName(s)} entfernt.` });
  }

  /** Aus der Disposition: einen Stopp, der nicht mehr zur Bestellung passt, auf ihren heutigen Stand bringen. */
  async function uebernehmen(tourId, stoppId, { von = null } = {}) {
    const stopp = (await store.stopps(tourId)).find((x) => x.id === stoppId);
    const s = stopp?.bestell_id ? await store.stoppZuBestellung(stopp.bestell_id) : null;
    if (!s || s.id !== stoppId) throw new FahrerFehler(404, 'stopp_nicht_gefunden', 'Stopp gehört zu keiner Bestellung in dieser Tour');
    const b = await holeBestellung(s.bestell_id);
    if (!b) throw new FahrerFehler(404, 'bestellung_nicht_gefunden', 'Bestellung im Shop nicht gefunden');
    const a = plan.stoppAbweichung(s, b);
    if (!a) return { status: 'unveraendert', achtung: false, text: 'Der Stopp passt schon zur Bestellung.' };
    if (a.storniert) return nachStorno(s.bestell_id, { von });
    return gesperrt(s) ? zuSpaet(s, 'Die Änderung') : uebernimm(s, a, von);
  }

  return { vorher, nachAenderung, nachStorno, uebernehmen };
}

/** Mit Portal-Datenbank und Shop-API, für die Routen. */
function standard() {
  const { shopFetch } = require('../routes/api/finance/shopClient');
  const hole = async (pfad) => {
    const res = await shopFetch(pfad);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Shop-API ${res.status}`);
    return res.json();
  };
  return erstelleBestellAbgleich({
    store: require('./fahrerTourPlanung'),
    holeBestellung: (id) => hole(`/admin/webshop-orders/${encodeURIComponent(id)}`),
    holeKunde: (id) => hole(`/admin/customers/${encodeURIComponent(id)}`),
  });
}

module.exports = { erstelleBestellAbgleich, standard };
