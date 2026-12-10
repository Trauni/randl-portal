/**
 * Büro-Korrektur und Storno eines Fahrer-Lieferscheins (#669): Fachregeln ohne Datenbank.
 *
 * Entscheidung Klaus 09.12.2026:
 * - Nur Lieferscheine, nur solange sie nicht an Lexware übergeben sind, nie bei laufender Übergabe.
 * - Korrigieren: geliefert und Leergut je Position, Begründung Pflicht. Der vom Kunden unterschriebene Stand bleibt
 *   unverändert (fahrer_beleg_position.geliefert/leergut); die Korrektur steht daneben (geliefert_korr/leergut_korr).
 *   Bestand, Summen, Abgleich und Lexware nehmen die korrigierten Werte.
 * - Stornieren: Begründung Pflicht, der Beleg bleibt sichtbar und bekommt keinen Lexware-Knopf mehr.
 * - Das Büro stellt keinen Beleg neu aus (ohne Unterschrift kein Lieferschein).
 *
 * Quittung von der Tour (#558, Entscheidung Klaus 10.12.2026): Das Büro kann sie stornieren, mit Begründung wie beim
 * Lieferschein. Korrigieren geht nicht, der kassierte Betrag steht auf dem Ausdruck. Der Barverkauf am Lager bleibt
 * beim Storno am Lager-Tablet (Sonder-PIN, nur am selben Tag).
 */
const { FahrerFehler } = require('./fahrerKrypto');
const { SPERRE_MS } = require('./fahrerLieferschein');
const { istQuittung } = require('./fahrerBelegPdf');

const MAX_MENGE = 9999;

const zahlOderNull = (v) => (v == null ? null : Number(v));
const rund2 = (x) => Math.round(x * 100) / 100;

/** Begründung: Pflicht, Leerraum zusammengefasst, 3 bis 500 Zeichen. */
function grund(wert) {
  const g = String(wert ?? '').replace(/\s+/g, ' ').trim();
  if (g.length < 3) throw new FahrerFehler(400, 'grund_fehlt', 'Bitte eine Begründung angeben');
  return g.slice(0, 500);
}

/** Warum der Beleg nicht (mehr) geändert werden kann, oder null. beleg: Zeile aus fahrer_beleg. */
function sperrgrund(beleg, jetzt = Date.now()) {
  if (istQuittung(beleg)) return 'Nur Lieferscheine lassen sich im Büro korrigieren; eine Quittung lässt sich nur stornieren';
  if (beleg.belegart !== 'LS') return 'Nur Lieferscheine lassen sich im Büro korrigieren oder stornieren';
  if (beleg.storniert_am) return 'Der Beleg ist storniert';
  if (beleg.lexware_id) return 'Der Lieferschein steht schon in Lexware; Änderungen bitte dort im Entwurf';
  if (beleg.lexware_sperre && jetzt - new Date(beleg.lexware_sperre).getTime() < SPERRE_MS) return 'Die Übergabe an Lexware läuft gerade';
  return null;
}

function pruefeBearbeitbar(beleg, jetzt) {
  const g = sperrgrund(beleg, jetzt);
  if (g) throw new FahrerFehler(409, 'nicht_aenderbar', g);
}

/**
 * Warum der Beleg im Büro nicht (mehr) storniert werden kann, oder null. Lieferschein: wie beim Korrigieren.
 * Quittung von der Tour (#558): solange sie nicht storniert ist; Lexware kennt sie nicht.
 */
function stornoSperrgrund(beleg, jetzt = Date.now()) {
  if (!istQuittung(beleg)) return sperrgrund(beleg, jetzt);
  return beleg.storniert_am ? 'Der Beleg ist storniert' : null;
}

function pruefeStornierbar(beleg, jetzt) {
  const g = stornoSperrgrund(beleg, jetzt);
  if (g) throw new FahrerFehler(409, 'nicht_aenderbar', g);
}

function menge(wert, was, bezeichnung) {
  const n = Number(wert);
  if (wert === '' || wert == null || !Number.isFinite(n) || n < 0 || n > MAX_MENGE) {
    throw new FahrerFehler(400, 'menge_ungueltig', `${was} bei „${bezeichnung}“: bitte eine Zahl von 0 bis ${MAX_MENGE}`);
  }
  return rund2(n);
}

/**
 * Korrektur planen.
 * positionen: [{ id, artikel_nr, bezeichnung, geliefert, leergut, geliefert_korr, leergut_korr }] (unterschriebener Stand + bisherige Korrektur)
 * eingaben:   [{ id, geliefert, leergut }] – die gewünschten Mengen; nicht genannte Positionen bleiben, wie sie sind.
 * Ergebnis: { zeilen: [{ id, geliefertKorr, leergutKorr }], aenderungen: [{ artikelNr, bezeichnung, vorher, nachher }] }
 * Gleicht ein Wert wieder dem unterschriebenen Stand, wird die Korrektur dort aufgehoben (NULL).
 */
function plane(positionen, eingaben) {
  if (!Array.isArray(eingaben) || !eingaben.length) throw new FahrerFehler(400, 'keine_aenderung', 'Keine Positionen übergeben');
  const nachId = new Map(positionen.map((p) => [Number(p.id), p]));
  const gesehen = new Set();
  const zeilen = [];
  const aenderungen = [];
  for (const e of eingaben) {
    const p = nachId.get(Number(e?.id));
    if (!p) throw new FahrerFehler(400, 'position_unbekannt', 'Position gehört nicht zu diesem Beleg');
    if (gesehen.has(Number(p.id))) throw new FahrerFehler(400, 'position_doppelt', `Position „${p.bezeichnung}“ doppelt`);
    gesehen.add(Number(p.id));
    const orig = { geliefert: Number(p.geliefert), leergut: Number(p.leergut) };
    const vorher = { geliefert: zahlOderNull(p.geliefert_korr) ?? orig.geliefert, leergut: zahlOderNull(p.leergut_korr) ?? orig.leergut };
    const nachher = { geliefert: menge(e.geliefert, 'Geliefert', p.bezeichnung), leergut: menge(e.leergut, 'Leergut', p.bezeichnung) };
    if (nachher.geliefert === vorher.geliefert && nachher.leergut === vorher.leergut) continue;
    zeilen.push({
      id: Number(p.id),
      geliefertKorr: nachher.geliefert === orig.geliefert ? null : nachher.geliefert,
      leergutKorr: nachher.leergut === orig.leergut ? null : nachher.leergut,
    });
    aenderungen.push({ artikelNr: p.artikel_nr || null, bezeichnung: p.bezeichnung, vorher, nachher });
  }
  if (!aenderungen.length) throw new FahrerFehler(400, 'keine_aenderung', 'Die Mengen sind unverändert');
  return { zeilen, aenderungen };
}

/** Lesbarer Text einer Änderung, für Verlauf und PDF: „Propan 11 kg: geliefert 3 → 2, Leergut 3 → 2“. */
function aenderungText(a) {
  const t = [];
  const z = (x) => String(x).replace('.', ',');
  if (a.vorher.geliefert !== a.nachher.geliefert) t.push(`geliefert ${z(a.vorher.geliefert)} → ${z(a.nachher.geliefert)}`);
  if (a.vorher.leergut !== a.nachher.leergut) t.push(`Leergut ${z(a.vorher.leergut)} → ${z(a.nachher.leergut)}`);
  return `${a.bezeichnung}: ${t.join(', ')}`;
}

module.exports = { grund, sperrgrund, pruefeBearbeitbar, stornoSperrgrund, pruefeStornierbar, plane, aenderungText, MAX_MENGE };
