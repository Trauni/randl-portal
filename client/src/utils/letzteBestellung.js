/**
 * „Erneut bestellen“: die letzte Bestellung genau dieses Kunden finden.
 *
 * Die Bestellliste des Shops kennt nur eine Freitextsuche (?q=, ILIKE '%…%' über Name,
 * Kundennummer, Lexware-Nummer und E-Mail). Mit der Kundennummer als Suchtext kommen
 * deshalb auch Bestellungen anderer Kunden zurück, deren Nummer sie enthält
 * (1234567 steckt in 12345678) – und war deren Bestellung neuer, wurde sie kopiert
 * (Fall vom 10.12.2026). Darum hier hart auf die Kunden-ID filtern.
 */

/** URL für die Bestellsuche; großes Limit, damit fremde Treffer die eigenen nicht verdrängen. */
export function letzteBestellungUrl(kunde) {
  const q = (kunde && (kunde.customer_number || kunde.lexware_customer_number)) || '';
  return '/api/finance/orders?limit=200&q=' + encodeURIComponent(q);
}

/** Neueste Bestellung des Kunden aus der Trefferliste, sonst null. */
export function letzteBestellungAus(orders, kunde) {
  if (!kunde || kunde.id == null || !Array.isArray(orders)) return null;
  const eigene = orders.filter((o) => o && o.customer_id != null && String(o.customer_id) === String(kunde.id));
  if (!eigene.length) return null;
  return eigene.reduce((neu, o) => (new Date(o.created_at) > new Date(neu.created_at) ? o : neu));
}
