/**
 * Kundenstamm für die Geräte der Fahrer-App (#516 Lager, #612 Fahrer-Tablet und Notfall-Handy): alle Kunden aus der
 * Shop-API, seitenweise, ohne im Portal ausgeblendete (customer_exclusions). Kundennummer wie auf der Tour:
 * Lexware-Nummer, sonst SER-Nummer. Ohne Nummer kein Eintrag.
 * Barzahler (#660): Kunden, deren SER-Nummer in customer_barzahler steht (SER-Bezahltyp Q). Alle anderen sind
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

/**
 * Kunde aus dem Shop → Eintrag für die App, oder null ohne Kundennummer.
 * @param {object} c
 * @param {Set<string>|null} [barzahler]  SER-Nummern der Barzahler; ohne Liste kein Feld „barzahler“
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
  // Immer über die SER-Nummer, auch wenn der Kunde auf der Tour schon unter seiner Lexware-Nummer läuft.
  if (barzahler) kunde.barzahler = c.customer_number != null && barzahler.has(String(c.customer_number).trim());
  return kunde;
}

/**
 * @param {object} deps
 * @param {(pfad: string) => Promise<Response>} deps.shopFetch
 * @param {() => Promise<Set<string|number>>} [deps.ausgeblendet]  IDs aus customer_exclusions
 * @param {() => Promise<Iterable<string|number>>} [deps.barzahler]  SER-Nummern aus customer_barzahler (#660)
 * @param {() => number} [deps.uhr]
 * @returns {(() => Promise<object[]>) & { mitStand: () => Promise<{ stand: string, kunden: object[] }> }}
 */
function erstelleKundenstamm({ shopFetch, ausgeblendet = async () => new Set(), barzahler = null, uhr = Date.now }) {
  let puffer = null;
  let laeuft = null;

  async function laden() {
    const raus = await ausgeblendet();
    const bar = barzahler ? new Set([...(await barzahler())].map((nr) => String(nr).trim())) : null;
    const kunden = new Map();
    // Die Shop-API zählt Seiten ab 0 (offset = page * limit).
    for (let seite = 0; seite < MAX_SEITEN; seite++) {
      const res = await shopFetch(`/admin/customers?limit=${SEITE}&page=${seite}`);
      if (!res.ok) throw new Error(`Shop-API ${res.status}`);
      const d = await res.json();
      const liste = d.customers || [];
      for (const c of liste) {
        if (raus.has(c.id)) continue;
        const k = kundeFuerApp(c, bar);
        if (k && !kunden.has(k.id)) kunden.set(k.id, k);
      }
      if (liste.length < SEITE || (d.total && (seite + 1) * SEITE >= d.total)) break;
    }
    return [...kunden.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  /** Stamm aus dem Zwischenspeicher oder neu aus dem Shop. Gleichzeitige Abrufe teilen sich einen Ladevorgang. */
  function aktuell() {
    if (puffer && uhr() - puffer.zeit < PUFFER_MS) return Promise.resolve(puffer);
    if (!laeuft) {
      laeuft = (async () => {
        const kunden = await laden();
        const pruefsumme = crypto.createHash('sha256').update(JSON.stringify(kunden)).digest('hex');
        const stand = puffer && puffer.pruefsumme === pruefsumme ? puffer.stand : new Date(uhr()).toISOString();
        puffer = { zeit: uhr(), kunden, pruefsumme, stand };
        return puffer;
      })().finally(() => { laeuft = null; });
    }
    return laeuft;
  }

  const holeKundenstamm = async () => (await aktuell()).kunden;
  holeKundenstamm.mitStand = async () => {
    const p = await aktuell();
    return { stand: p.stand, kunden: p.kunden };
  };
  return holeKundenstamm;
}

module.exports = { erstelleKundenstamm, kundeFuerApp };
