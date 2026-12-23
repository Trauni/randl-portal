/**
 * Kundenstamm für die Geräte der Fahrer-App (#516 Lager, #612 Fahrer-Tablet und Notfall-Handy): alle Kunden aus der
 * Shop-API, seitenweise, ohne im Portal ausgeblendete (customer_exclusions). Kundennummer wie auf der Tour:
 * Lexware-Nummer, sonst SER-Nummer. Ohne Nummer kein Eintrag.
 * Barzahler (#660): Kunden in customer_barzahler, über die Shop-Kunden-ID (Schalter im Kundenmodul) oder die alte
 * SER-Nummer (Erstbefüllung aus SER, Bezahltyp Q). Alle anderen sind
 * Rechnungskunden. Ohne diese Liste bleibt das Feld weg (die Geräte bekommen dann null).
 * Kurzer Zwischenspeicher, damit nicht jeder Abruf von /heute den ganzen Stamm aus dem Shop zieht.
 *
 * Stand (#612): Zeitpunkt, zu dem das Portal zuletzt einen geänderten Stamm gesehen hat. Die App schickt ihren Stand
 * bei /heute mit; ist er gleich, bleibt der Stamm aus der Antwort weg. Der Stand lebt nur im Arbeitsspeicher: Nach
 * einem Neustart des Portals holt jedes Gerät den Stamm einmal ganz.
 */
const crypto = require('crypto');

const SEITE = 500;
const MAX_SEITEN = 40;
const PUFFER_MS = 10 * 60 * 1000;
const PAUSE_MS = 60 * 1000; // nach einem Fehlschlag wartet die Anzeige im Büro so lange nicht noch einmal auf den Shop

/**
 * Schlüssel einer Zeile aus customer_barzahler: SER-Nummer als Text, Shop-ID als „id:<id>“.
 * @param {{ ser_nr?: string|null, kunde_id?: string|null }} r
 */
const barzahlerSchluessel = (r) => [r.ser_nr != null && String(r.ser_nr).trim() ? String(r.ser_nr).trim() : null, r.kunde_id != null ? `id:${r.kunde_id}` : null].filter(Boolean);

/** Ist der Shop-Kunde c Barzahler? schluessel: Set aus barzahlerSchluessel. */
const istBarzahler = (c, schluessel) => (c.id != null && schluessel.has(`id:${c.id}`))
  || (c.customer_number != null && String(c.customer_number).trim() !== '' && schluessel.has(String(c.customer_number).trim()));

/**
 * Kunde aus dem Shop → Eintrag für die App, oder null ohne Kundennummer.
 * @param {object} c
 * @param {Set<string>|null} [barzahler]  Schlüssel der Barzahler (barzahlerSchluessel); ohne Liste kein Feld „barzahler“
 */
function kundeFuerApp(c, barzahler = null) {
  const id = c.lexware_customer_number || c.customer_number || null;
  if (!id) return null;
  // Wie die Tourplanung (fahrerPlanung.kundeAnsicht), damit der Kunde am Lager genauso heißt wie auf der Tour.
  const name = c.name || c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || String(id);
  const ort = [c.billing_zip, c.billing_city].filter(Boolean).join(' ');
  const adresse = [c.billing_street, ort].filter(Boolean).join(', ') || null;
  const kunde = { id: String(id), name, adresse };
  // #686: Telefon nur für den A4-Ausdruck im Büro; die Geräte bekommen ihre Felder einzeln (touren.js), also ohne Telefon.
  if (c.phone) kunde.telefon = String(c.phone).trim();
  // Über die Shop-ID oder die SER-Nummer, auch wenn der Kunde auf der Tour schon unter seiner Lexware-Nummer läuft.
  if (barzahler) kunde.barzahler = istBarzahler(c, barzahler);
  return kunde;
}

/**
 * Barzahler je Kundennummer fürs Büro (#735): Map(Nummer → true/false) über Lexware- und SER-Nummer, denn Stopp und Beleg
 * behalten die Nummer vom Tag der Planung. Eine Lexware-Nummer geht vor einer gleichlautenden SER-Nummer. Hängt eine
 * Nummer an zwei Shop-Kunden, genügt das Kennzeichen an einem. Mit den im Portal ausgeblendeten Kunden.
 */
function barzahlerJeNummer(kunden, schluessel) {
  const jeFeld = (feld) => {
    const m = new Map();
    for (const c of kunden) {
      const nr = String(c[feld] ?? '').trim();
      if (nr) m.set(nr, m.get(nr) || istBarzahler(c, schluessel));
    }
    return m;
  };
  return new Map([...jeFeld('customer_number'), ...jeFeld('lexware_customer_number')]);
}

/**
 * @param {object} deps
 * @param {(pfad: string) => Promise<Response>} deps.shopFetch
 * @param {() => Promise<Set<string|number>>} [deps.ausgeblendet]  IDs aus customer_exclusions
 * @param {() => Promise<Iterable<string|number>>} [deps.barzahler]  Schlüssel aus customer_barzahler (#660, barzahlerSchluessel)
 * @param {() => number} [deps.uhr]
 * @returns {(() => Promise<object[]>) & { mitStand: () => Promise<{ stand: string, kunden: object[] }>, vergiss: () => void,
 *   barzahlerKarte: (o?: { frisch?: boolean, fristMs?: number }) => Promise<Map<string, boolean>> }}
 */
function erstelleKundenstamm({ shopFetch, ausgeblendet = async () => new Set(), barzahler = null, uhr = Date.now }) {
  let puffer = null;
  let laeuft = null;
  let ausgabe = 0;    // zählt vergiss(): Ein Ladevorgang von davor gilt nicht mehr
  let pauseBis = 0;

  async function laden() {
    const raus = await ausgeblendet();
    const bar = barzahler ? new Set([...(await barzahler())].map((nr) => String(nr).trim())) : null;
    const kunden = new Map();
    const quelle = new Map(); // Nummer → Shop-Kunde, von dem der Eintrag stammt
    const alle = [];
    // Die Shop-API zählt Seiten ab 0 (offset = page * limit).
    for (let seite = 0; seite < MAX_SEITEN; seite++) {
      const res = await shopFetch(`/admin/customers?limit=${SEITE}&page=${seite}`);
      if (!res.ok) throw new Error(`Shop-API ${res.status}`);
      const d = await res.json();
      const liste = d.customers || [];
      alle.push(...liste);
      for (const c of liste) {
        if (raus.has(c.id)) continue;
        const k = kundeFuerApp(c, bar);
        if (k && !kunden.has(k.id)) { kunden.set(k.id, k); quelle.set(k.id, c); }
      }
      if (liste.length < SEITE || (d.total && (seite + 1) * SEITE >= d.total)) break;
    }
    // Zwei Shop-Kunden mit derselben Lexware-Nummer (#735): Das Kennzeichen darf auch am zweiten stehen. Nicht bei einer
    // SER-Nummer, die nur zufällig so heißt wie die Lexware-Nummer eines anderen Kunden.
    for (const c of alle) {
      const nr = String(c.lexware_customer_number || '');
      if (!nr || raus.has(c.id) || !bar || !istBarzahler(c, bar)) continue;
      if (String(quelle.get(nr)?.lexware_customer_number || '') === nr) kunden.get(nr).barzahler = true;
    }
    return {
      kunden: [...kunden.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
      karte: bar ? barzahlerJeNummer(alle, bar) : new Map(),
    };
  }

  /** Stamm aus dem Zwischenspeicher oder neu aus dem Shop. Gleichzeitige Abrufe teilen sich einen Ladevorgang. */
  function aktuell() {
    if (puffer && uhr() - puffer.zeit < PUFFER_MS) return Promise.resolve(puffer);
    if (!laeuft) {
      laeuft = (async () => {
        let geladen, meine;
        do { meine = ausgabe; geladen = await laden(); } while (meine !== ausgabe); // Schalter während des Ladens: noch einmal
        const { kunden, karte } = geladen;
        const pruefsumme = crypto.createHash('sha256').update(JSON.stringify(kunden)).digest('hex');
        const stand = puffer && puffer.pruefsumme === pruefsumme ? puffer.stand : new Date(uhr()).toISOString();
        puffer = { zeit: uhr(), kunden, karte, pruefsumme, stand };
        return puffer;
      })().finally(() => { laeuft = null; });
    }
    return laeuft;
  }

  const holeKundenstamm = async () => (await aktuell()).kunden;
  /** Nach einer Änderung im Portal (Barzahler-Schalter): beim nächsten Abruf neu laden. */
  holeKundenstamm.vergiss = () => { puffer = null; ausgabe++; pauseBis = 0; };
  holeKundenstamm.mitStand = async () => {
    const p = await aktuell();
    return { stand: p.stand, kunden: p.kunden };
  };
  /**
   * Karte aus barzahlerJeNummer; leer = nicht feststellbar. Für die Anzeige wartet niemand lange: Ein abgelaufener Stamm
   * wird noch gezeigt und im Hintergrund erneuert, nach einem Fehlschlag ist kurz Pause. frisch: vor der Übergabe an Lexware.
   */
  holeKundenstamm.barzahlerKarte = async ({ frisch = false, fristMs = 3000 } = {}) => {
    if (!frisch && puffer) {
      aktuell().catch((err) => console.error(`[Barzahler] Kundenstamm nicht erneuert: ${err.message}`));
      return puffer.karte;
    }
    if (!frisch && uhr() < pauseBis) return new Map();
    let wecker;
    const frist = new Promise((_, nein) => { wecker = setTimeout(() => nein(new Error(`keine Antwort nach ${fristMs} ms`)), fristMs); });
    try {
      return (await Promise.race([aktuell(), frist])).karte;
    } catch (err) {
      console.error(`[Barzahler] Kennzeichen nicht geladen: ${err.message}`);
      pauseBis = uhr() + PAUSE_MS;
      return new Map();
    } finally { clearTimeout(wecker); }
  };
  return holeKundenstamm;
}

module.exports = { erstelleKundenstamm, barzahlerJeNummer, kundeFuerApp, barzahlerSchluessel, istBarzahler };
