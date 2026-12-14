/**
 * Leergewicht (Tara) für Gewichtsrechnungen (#682, Feedback zur Pflegeliste).
 *
 * Gepflegt wird es nur an der Flasche: an Pfand (P) und Kaufflasche (S). Eine Füllung (F) ist nur der Inhalt einer
 * Flasche; ihr Leergewicht ist das ihrer verknüpften Pfandflasche, sonst ihrer Kaufflasche. Hat sie keine, lässt sich
 * kein Gesamtgewicht rechnen (null).
 *
 * Übergang: Die Werte aus #572 (Mail Widmann) stehen zum Teil noch an Füllungen. Hat die verknüpfte Flasche noch kein
 * Leergewicht, gilt dieser alte Wert weiter, bis er an der Flasche gepflegt ist.
 */

const zahlOderNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Typen, an denen das Leergewicht gepflegt wird. */
const FLASCHEN_TYPEN = ['P', 'S'];

/**
 * @param {object} a           Zeile aus gas_artikel (typ, leergewicht_kg, pfand_artikel_nr, kaufflasche_artikel_nr)
 * @param {(nr: string) => object|undefined} flasche  sucht einen Artikel nach Nummer
 * @returns {number|null} Leergewicht in kg
 */
function leergewichtFuer(a, flasche) {
  if (!a) return null;
  if (a.typ !== 'F') return zahlOderNull(a.leergewicht_kg);
  const nr = a.pfand_artikel_nr || a.kaufflasche_artikel_nr;
  if (!nr) return null;
  const vonFlasche = zahlOderNull(flasche(nr)?.leergewicht_kg);
  return vonFlasche != null ? vonFlasche : zahlOderNull(a.leergewicht_kg);
}

module.exports = { leergewichtFuer, FLASCHEN_TYPEN };
