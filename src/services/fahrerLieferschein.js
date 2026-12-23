/**
 * Lieferschein in Lexware aus einem Fahrer-Beleg (#644, #611). Entscheidungen Klaus 09.12.2026:
 *
 *  1. Erst nach dem Abschluss der Tour in der Disposition (Büro-Check, #639) gibt es je Beleg den Knopf. Kein Sammelknopf.
 *  2. Vorher zeigt der Beleg den Abgleich bestellt ↔ geliefert ↔ Leergut, Abweichungen hervorgehoben.
 *  3. Lexware: Lieferschein als Entwurf (POST /v1/delivery-notes ohne finalize). Das Büro schließt in Lexware ab.
 *  4. Kunde: Lexware-Kontakt des Shop-Kunden (customers.lexware_id). Fehlt er, ist nur dieser Beleg gesperrt.
 *  5. Positionen: gelieferte Mengen aus dem Beleg, Artikel über gas_artikel.lexware_id, Preis = Listenpreis des
 *     Lexware-Artikels. Fehlt einem Artikel die lexware_id, ist der Beleg gesperrt (mit Artikel im Hinweis).
 *     Sonderpreise (#672): Die API liefert keine Kundenpreise, und ohne unitPrice setzt Lexware 0,00 € ein (Test
 *     10.12.2026). Darum bleibt der Listenpreis; das Büro passt Sonderpreise im Entwurf an (Hinweis in der Vorschau).
 *  6. Pfand: nur bei Differenz eine Zeile mit dem Pfandartikel, Menge = voll geliefert − Leergut zurück (je Pfandartikel
 *     über den ganzen Beleg). Kommt mehr Leergut zurück als voll geliefert, wird es dieselbe Zeile mit negativer Menge:
 *     zurückgenommene Ware (Klaus 10.12.2026, vorher eine Textzeile).
 *  7. Nutzung: mehr voll als leer → Nutzungsflaschen-Artikel mit der Differenz. Steht die Nutzung schon als eigene
 *     Position auf dem Beleg, zählt sie mit. Mehr leer als voll: Textzeile.
 *     Hat eine Füllung weder Pfand- noch Nutzungsflasche zugewiesen, steht die Flaschen-Differenz als Textzeile da
 *     (Klaus 10.12.2026: sollte es nicht geben, wird mit der neuen Warenwirtschaft geprüft).
 *  8. Danach Shop-Bestellung auf fertig (done). Weniger geliefert als bestellt: Rest verfällt.
 *  9. Barzahler: kein Sonderweg (#558 offen).
 *
 * Dieses Modul: reine Funktionen (Abgleich, Zeilen, Sperren, Texte) und der Ablauf mit eingesteckten Abhängigkeiten,
 * damit sich alles ohne Lexware, Shop und Datenbank testen lässt.
 */

const STEUERSATZ_STANDARD = 19;
const KEIN_LEERGUT = new Set(['Z', 'S', 'D']); // Zubehör, Nutzung, Dienstleistung: dort gibt es kein Leergut
const SPERRE_MS = 2 * 60 * 1000;
// Füllung in einer Flasche; Paletten und Kappen zählen nicht (wie artikelstamm.zaehltAlsFlasche)
const istFlasche = (a) => a.typ === 'F' && a.zaehlt_als_flasche !== 0 && a.zaehlt_als_flasche !== false && !/palette|kappe/i.test(a.bezeichnung || '');

const zahl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));
const rund = (x) => Math.round(x * 10000) / 10000; // Lexware: bis 4 Nachkommastellen
const mengeText = (x) => String(rund(x)).replace('.', ',');

/** Deutsches Datum TT.MM.JJJJ eines Zeitpunkts in Berlin. */
function datumDe(d) {
  if (!d) return '';
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d));
}

/** Zeitpunkt → Lexware-Datum: Tag in Berlin, 00:00 mit dem Berliner Versatz dieses Tages (z. B. 2026-12-17T00:00:00.000+01:00). */
function lexwareDatum(d) {
  const t = new Date(d);
  const teile = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(t).map((p) => [p.type, p.value]));
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(t)
    .find((p) => p.type === 'timeZoneName')?.value || 'GMT+01:00';
  const versatz = name === 'GMT' ? '+00:00' : name.replace('GMT', '');
  return `${teile.year}-${teile.month}-${teile.day}T00:00:00.000${versatz}`;
}

/** Nummer der Shop-Bestellung, wie Kundenmail und Lexware-Bemerkung des Shops sie zeigen (erste 8 Zeichen der ID). */
const shopNummer = (id) => (id ? `#${String(id).slice(0, 8).toUpperCase()}` : null);

/**
 * Abgleich bestellt ↔ geliefert ↔ Leergut je Artikel (Entscheidung 2).
 * positionen: Belegpositionen [{ artikel_nr, bezeichnung, soll, geliefert, leergut }]
 * bestellt:   Stopp-Positionen [{ artikel_nr, soll_menge, soll_leergut }] (leer bei Beleg ohne Bestellung)
 * artikel:    { [artikel_nr]: { typ, bezeichnung } }
 * Leergut erwartet: bestelltes Leergut, sonst Tausch 1:1 zur bestellten Menge; bei Zubehör und Nutzung 0.
 */
function abgleich({ positionen, bestellt = [], artikel = {} }) {
  const zeilen = new Map();
  const zeile = (nr, bezeichnung) => {
    const k = nr || `ohne:${bezeichnung}`;
    if (!zeilen.has(k)) zeilen.set(k, { artikelNr: nr || null, bezeichnung: bezeichnung || artikel[nr]?.bezeichnung || nr || '?', bestellt: 0, bestelltLeergut: null, geliefert: 0, leergut: 0, inBestellung: false });
    return zeilen.get(k);
  };
  for (const s of bestellt) {
    const z = zeile(s.artikel_nr, artikel[s.artikel_nr]?.bezeichnung);
    z.inBestellung = true;
    z.bestellt += zahl(s.soll_menge);
    if (s.soll_leergut != null) z.bestelltLeergut = (z.bestelltLeergut || 0) + zahl(s.soll_leergut);
  }
  for (const p of positionen) {
    const z = zeile(p.artikel_nr, p.bezeichnung);
    if (p.bezeichnung) z.bezeichnung = p.bezeichnung;
    z.geliefert += zahl(p.geliefert);
    z.leergut += zahl(p.leergut);
  }
  const mitBestellung = bestellt.length > 0;
  return [...zeilen.values()].map((z) => {
    const ohneLeergut = KEIN_LEERGUT.has(artikel[z.artikelNr]?.typ);
    const leergutErwartet = !mitBestellung ? null : ohneLeergut ? 0 : (z.bestelltLeergut ?? z.bestellt);
    const abweichungMenge = mitBestellung && rund(z.geliefert) !== rund(z.bestellt);
    const abweichungLeergut = mitBestellung && rund(z.leergut) !== rund(leergutErwartet);
    return {
      artikelNr: z.artikelNr, bezeichnung: z.bezeichnung, bestellt: mitBestellung ? rund(z.bestellt) : null,
      geliefert: rund(z.geliefert), leergut: rund(z.leergut), leergutErwartet: leergutErwartet == null ? null : rund(leergutErwartet),
      abweichungMenge, abweichungLeergut, nichtBestellt: mitBestellung && !z.inBestellung,
    };
  });
}

/** Lexware-Zeile für einen Artikel; Preis aus dem Lexware-Artikel (Listenpreis, netto). */
function artikelZeile(lex, menge) {
  const preis = lex.price || {};
  const zeile = {
    type: lex.type === 'SERVICE' ? 'service' : 'material',
    id: lex.id,
    name: lex.title || lex.articleNumber || 'Artikel',
    quantity: rund(menge),
    unitName: lex.unitName || 'Stück',
  };
  if (preis.netPrice != null && Number.isFinite(Number(preis.netPrice))) {
    zeile.unitPrice = { currency: 'EUR', netAmount: Number(preis.netPrice), taxRatePercentage: Number(preis.taxRate ?? STEUERSATZ_STANDARD) };
  }
  return zeile;
}

/**
 * Lexware-Zeilen aus den Belegpositionen (Entscheidungen 5–7).
 * artikel:    { [artikel_nr]: Zeile aus gas_artikel (typ, bezeichnung, lexware_id, pfand_artikel_nr, kaufflasche_artikel_nr) },
 *             inklusive der Pfand- und Nutzungsflaschen-Artikel
 * lexArtikel: Map lexware_id → Lexware-Artikel ({ id, title, type, unitName, price, archived })
 * Ergebnis: { lineItems, sperren: [Text], hinweise: [Text] }
 */
function baueZeilen({ positionen, artikel, lexArtikel }) {
  const lineItems = [];
  const sperren = [];
  const texte = [];
  const pfand = new Map();   // Pfandartikel → voll − leer
  const kauf = new Map();    // Nutzungsflaschen-Artikel → { bedarf, schonDa }
  const ohneFlasche = new Map(); // Füllung ohne Pfand- und Nutzungsflasche → voll − leer

  const lexFuer = (nr, wozu) => {
    const a = artikel[nr];
    if (!a) { sperren.push(`${wozu} ${nr}: nicht im Artikelstamm`); return null; }
    if (!a.lexware_id) { sperren.push(`${wozu} ${nr} (${a.bezeichnung || 'ohne Bezeichnung'}): keine Lexware-ID im Artikelstamm`); return null; }
    const lex = lexArtikel.get(a.lexware_id);
    if (!lex) { sperren.push(`${wozu} ${nr} (${a.bezeichnung || ''}): in Lexware nicht gefunden`); return null; }
    if (lex.archived) { sperren.push(`${wozu} ${nr} (${a.bezeichnung || ''}): in Lexware archiviert`); return null; }
    return lex;
  };

  for (const p of positionen) {
    const geliefert = zahl(p.geliefert);
    const leer = zahl(p.leergut);
    if (!p.artikel_nr) {
      if (geliefert > 0 || leer > 0) sperren.push(`Position „${p.bezeichnung}“: ohne Artikelnummer`);
      continue;
    }
    const a = artikel[p.artikel_nr];
    if (!a) { sperren.push(`Artikel ${p.artikel_nr} (${p.bezeichnung || ''}): nicht im Artikelstamm`); continue; }

    if (a.typ === 'P') {                       // Pfandflasche als eigene Position: geht nur über die Pfand-Bilanz
      pfand.set(a.artikel_nr, (pfand.get(a.artikel_nr) || 0) + geliefert - leer);
      continue;
    }
    if (geliefert > 0) {
      const lex = lexFuer(p.artikel_nr, 'Artikel');
      if (lex) lineItems.push(artikelZeile(lex, geliefert));
    }
    if (a.typ === 'S') {                // Nutzung als eigene Position: zählt beim Bedarf mit
      const k = kauf.get(a.artikel_nr) || { bedarf: 0, schonDa: 0 };
      k.schonDa += geliefert;
      kauf.set(a.artikel_nr, k);
    } else if (a.pfand_artikel_nr) {
      pfand.set(a.pfand_artikel_nr, (pfand.get(a.pfand_artikel_nr) || 0) + geliefert - leer);
    } else if (a.kaufflasche_artikel_nr) {
      const k = kauf.get(a.kaufflasche_artikel_nr) || { bedarf: 0, schonDa: 0 };
      k.bedarf += geliefert - leer;
      kauf.set(a.kaufflasche_artikel_nr, k);
    } else if (istFlasche(a)) {
      ohneFlasche.set(a.artikel_nr, (ohneFlasche.get(a.artikel_nr) || 0) + geliefert - leer);
    }
  }

  for (const [nr, bilanz] of pfand) {
    const b = rund(bilanz);
    if (b !== 0) {                             // negativ: mehr Leergut zurückgenommen als voll geliefert
      const lex = lexFuer(nr, 'Pfandartikel');
      if (lex) lineItems.push(artikelZeile(lex, b));
    }
  }
  for (const [nr, k] of kauf) {
    const name = artikel[nr]?.bezeichnung || nr;
    const dazu = rund(k.bedarf - k.schonDa);
    if (dazu > 0) {
      const lex = lexFuer(nr, 'Nutzung');
      if (lex) lineItems.push(artikelZeile(lex, dazu));
    } else if (rund(k.bedarf) < 0) {
      texte.push(`Nutzung: ${mengeText(-k.bedarf)} × leere Flasche (${name}) mehr zurückgenommen als voll geliefert`);
    }
  }
  for (const [nr, bilanz] of ohneFlasche) {
    const b = rund(bilanz);
    const name = artikel[nr]?.bezeichnung || nr;
    if (b > 0) texte.push(`Flaschen zu ${name}: ${mengeText(b)} mehr voll geliefert als leer zurückgenommen`);
    else if (b < 0) texte.push(`Flaschen zu ${name}: ${mengeText(-b)} mehr leer zurückgenommen als voll geliefert`);
  }
  for (const t of texte) lineItems.push({ type: 'text', name: t.slice(0, 255) });

  if (!lineItems.some((z) => z.type !== 'text') && !sperren.length) sperren.push('Der Beleg hat keine gelieferte Position');
  return { lineItems, sperren, texte };
}

/** Einleitung und Bemerkung des Lieferscheins (Vorgaben Klaus). */
function texte({ beleg, bestellung }) {
  const abholung = istAbholung(beleg);
  const ausgegeben = beleg.fahrer_name || (istVomPc(beleg) ? beleg.verkaeufer : null);
  const einleitung = [
    abholung ? `Abholung am Lager, Beleg ${beleg.ls_nummer} vom ${datumDe(beleg.erstellt_am)}` : `Fahrer-Beleg ${beleg.ls_nummer}, geliefert am ${datumDe(beleg.erstellt_am)}`,
    abholung ? (ausgegeben ? `Ausgegeben von: ${ausgegeben}` : null)
      : beleg.tour_name ? `Tour: ${beleg.tour_name}${beleg.fahrer_name ? `, Fahrer: ${beleg.fahrer_name}` : ''}` : (beleg.fahrer_name ? `Fahrer: ${beleg.fahrer_name}` : null),
    bestellung ? `Shop-Bestellung ${shopNummer(bestellung.id)}${bestellung.kunden_bestellnr ? `, Ihre Bestellnummer: ${bestellung.kunden_bestellnr}` : ''}` : (beleg.manuell ? 'Ohne Bestellung (vom Fahrer angelegt)' : null),
  ].filter(Boolean).join('\n');
  const bemerkung = beleg.art === 'abgestellt'
    ? `Abgestellt, Kunde nicht angetroffen${beleg.abstellort ? `. Ort: ${beleg.abstellort}` : ''}.`
    // Am PC unterschreibt niemand: nur sagen, wer die Ware bekommen hat
    : (beleg.unterzeichner ? `${istVomPc(beleg) ? 'Abgeholt von' : 'Empfang bestätigt von'} ${beleg.unterzeichner}.` : null);
  return { einleitung, bemerkung };
}

/** Lieferschein-Entwurf für Lexware. */
function payload({ beleg, bestellung, kontaktId, lineItems }) {
  const t = texte({ beleg, bestellung });
  const tag = lexwareDatum(beleg.erstellt_am);
  const p = {
    voucherDate: tag,
    address: { contactId: kontaktId },
    lineItems,
    taxConditions: { taxType: 'net' },
    shippingConditions: { shippingType: 'delivery', shippingDate: tag },
    title: 'Lieferschein',
    introduction: t.einleitung,
  };
  if (t.bemerkung) p.remark = t.bemerkung;
  return p;
}

/**
 * Warum der Knopf für diesen Beleg (noch) nicht geht – Gründe, die nicht an Artikeln oder dem Kunden hängen.
 * null = Knopf gar nicht zeigen (kein Lieferschein vorgesehen), [] = frei.
 */
/**
 * Abholung am Lager (#669, Entscheidung Klaus 09.12.2026): Lieferschein vom Lager-Tablet ohne Tour. Er ist mit der
 * Unterschrift fertig und braucht keinen Büro-Check; der Lexware-Knopf ist sofort frei. Ebenso ein Lieferschein vom PC (#724).
 */
const istVomPc = (beleg) => beleg.geraet_rolle === 'buero';
const istAbholung = (beleg) => beleg.belegart === 'LS' && !beleg.tour_id && (beleg.geraet_rolle === 'lager' || istVomPc(beleg));

function belegSperren(beleg, jetzt = Date.now()) {
  if (beleg.belegart !== 'LS') return null;            // Barverkauf am Lager und Quittung von der Tour (#558): kein Lexware-Lieferschein
  if (beleg.storniert_am) return null;                 // stornierter Beleg: kein Knopf
  const gruende = [];
  if (!istAbholung(beleg)) {
    if (!beleg.tour_id) gruende.push('Der Beleg gehört zu keiner Tour');
    else if (beleg.tour_status !== 'storniert' && !beleg.buero_check_am) gruende.push('Die Tour ist noch nicht abgeschlossen (Büro-Check in der Disposition)');
  }
  if (beleg.lexware_sperre && jetzt - new Date(beleg.lexware_sperre).getTime() < SPERRE_MS) gruende.push('Die Übergabe läuft gerade');
  return gruende;
}

/** Welche Rückfrage braucht die Übergabe (#735)? 'ja' = Barzahler, 'unbekannt' = nicht feststellbar, null = keine. */
const barzahlerFrage = (barzahler) => (barzahler === true ? 'ja' : barzahler === false ? null : 'unbekannt');

/** Shop-Kunde → Lexware-Kontakt-ID, oder null. */
const kontaktVon = (kunde) => (kunde && kunde.lexware_id ? String(kunde.lexware_id) : null);

/**
 * Ablauf mit Abhängigkeiten.
 * deps.store: belegFuerLexware(nummer), bestelltePositionen(stoppId), artikelZu(nummern), sperreSetzen(nummer, jetzt),
 *             sperreLoesen(nummer), uebergabeSpeichern(nummer, { id, am, von }), fehlerSpeichern(nummer, text, am),
 *             bestellungSpeichern(nummer, { am, fehler })
 * deps.lexware: { createVoucher(typ, payload, { vorgaenger }) }
 * deps.ladeLexArtikel: () => Promise<Lexware-Artikel[]>
 * deps.istBarzahler: ({ kunde, kundeNr }) => true|false|null (#735, null = nicht feststellbar)
 * deps.shop: { bestellung(id), kunde(id), sucheKunden(q), bestellungFertig(id) → { done } }
 */
function erstelleLieferscheinDienst({ store, lexware, ladeLexArtikel, shop, istBarzahler, uhr = Date.now }) {
  async function kundeZu(beleg, bestellung) {
    if (bestellung?.customer_id) {
      const k = await shop.kunde(bestellung.customer_id);
      if (k) return k;
    }
    const nr = String(beleg.kunde_nr || '').trim();
    if (!nr) return null;
    const treffer = (await shop.sucheKunden(nr)).filter((c) => String(c.lexware_customer_number || '') === nr || String(c.customer_number || '') === nr);
    const mitLexware = treffer.filter((c) => c.lexware_id);
    if (mitLexware.length > 1 && new Set(mitLexware.map((c) => c.lexware_id)).size > 1) return { mehrdeutig: true, anzahl: mitLexware.length };
    return mitLexware[0] || treffer[0] || null;
  }

  /** Alles, was der Beleg vor dem Knopf zeigt: Abgleich, geplante Zeilen, Sperren, Status. */
  async function vorbereiten(nummer) {
    const beleg = await store.belegFuerLexware(nummer);
    if (!beleg) return null;
    const status = {
      lexwareId: beleg.lexware_id || null, am: beleg.lexware_am || null, von: beleg.lexware_von || null, barzahler: beleg.lexware_barzahler || null,
      fehler: beleg.lexware_fehler || null, fehlerAm: beleg.lexware_fehler_am || null,
      bestellungFertigAm: beleg.bestellung_fertig_am || null, bestellungFehler: beleg.bestellung_fehler || null,
    };
    const grund = belegSperren(beleg, uhr());
    if (grund === null) return { beleg, moeglich: false, status };

    const bestellt = beleg.stopp_id ? await store.bestelltePositionen(beleg.stopp_id)
      : beleg.bestell_id && istVomPc(beleg) ? await store.bestellteAusBeleg(nummer) : [];
    const nummern = [...beleg.positionen.map((p) => p.artikel_nr), ...bestellt.map((s) => s.artikel_nr)].filter(Boolean);
    const artikel = await store.artikelZu(nummern);
    const ergebnis = { beleg, moeglich: true, status, abgleich: abgleich({ positionen: beleg.positionen, bestellt, artikel }), sperren: [...grund], zeilen: [], hinweise: [] };
    if (beleg.bestell_id) {
      for (const x of await store.belegeNebenPc(beleg.bestell_id, nummer)) {
        ergebnis.hinweise.push(`Zu dieser Bestellung gibt es auch den Beleg ${x.ls_nummer}${x.lexware_id ? ' (schon in Lexware)' : ''}. Wurde wirklich zweimal geliefert? Sonst einen der beiden stornieren.`);
      }
    }
    if (status.lexwareId) return ergebnis;            // schon übergeben: kein zweites Erstellen

    let bestellung = null;
    if (beleg.bestell_id && !beleg.manuell) {
      try { bestellung = await shop.bestellung(beleg.bestell_id); } catch (err) { ergebnis.sperren.push(`Shop nicht erreichbar: ${err.message}`); }
    }
    let kunde = null;
    try { kunde = await kundeZu(beleg, bestellung); } catch (err) { ergebnis.sperren.push(`Shop nicht erreichbar: ${err.message}`); }
    if (kunde?.mehrdeutig) ergebnis.sperren.push(`Kundennummer ${beleg.kunde_nr} passt auf ${kunde.anzahl} Shop-Kunden mit verschiedenen Lexware-Kontakten`);
    else if (!kontaktVon(kunde)) ergebnis.sperren.push('Kunde erst in Lexware anlegen bzw. verknüpfen');

    // #735: Barzahler haben schon bezahlt; ein Lieferschein in Lexware führt zu einer zweiten Rechnung
    try {
      ergebnis.barzahler = await istBarzahler({ kunde: kunde?.mehrdeutig ? null : kunde, kundeNr: beleg.kunde_nr });
    } catch (err) {
      console.error(`[Lieferschein] ${nummer}: Barzahler nicht feststellbar (${err.message})`);
      ergebnis.barzahler = null;
    }

    let lexArtikel = new Map();
    try { lexArtikel = new Map((await ladeLexArtikel()).map((a) => [String(a.id), a])); } catch (err) { ergebnis.sperren.push(`Lexware nicht erreichbar: ${err.message}`); }
    const z = baueZeilen({ positionen: beleg.positionen, artikel, lexArtikel });
    ergebnis.sperren.push(...z.sperren);
    ergebnis.zeilen = z.lineItems.map((l) => ({ art: l.type, name: l.name, menge: l.quantity ?? null, einheit: l.unitName || null, nettoPreis: l.unitPrice?.netAmount ?? null }));
    ergebnis.lineItems = z.lineItems;
    ergebnis.bestellung = bestellung;
    ergebnis.kontaktId = kontaktVon(kunde?.mehrdeutig ? null : kunde);
    ergebnis.kunde = kunde && !kunde.mehrdeutig ? { name: kunde.name || kunde.company_name || null, lexwareNr: kunde.lexware_customer_number || null } : null;
    return ergebnis;
  }

  /**
   * Lieferschein anlegen. bestaetigt: Antwort auf die Rückfrage bei Barzahlern (#735), 'ja' oder 'unbekannt', passend zum
   * Kennzeichen; ohne sie wird bei Barzahlern und bei unklarem Kennzeichen nichts übergeben. Ergebnis: { lexwareId, bestellung: 'fertig'|'war_fertig'|'keine'|'fehler', hinweis? }
   * Wirft { status, code, message } bei Sperre; Lexware-Fehler werden am Beleg gespeichert und weitergeworfen.
   */
  async function uebergeben(nummer, von, { bestaetigt = null } = {}) {
    const v = await vorbereiten(nummer);
    if (!v) throw Object.assign(new Error('Beleg nicht gefunden'), { status: 404, code: 'nicht_gefunden' });
    if (!v.moeglich) throw Object.assign(new Error('Für diesen Beleg gibt es keinen Lieferschein'), { status: 409, code: 'nicht_vorgesehen' });
    if (v.status.lexwareId) throw Object.assign(new Error('Der Lieferschein ist schon in Lexware angelegt'), { status: 409, code: 'schon_uebergeben' });
    if (v.sperren.length) throw Object.assign(new Error(v.sperren.join(' · ')), { status: 409, code: 'gesperrt', sperren: v.sperren });
    const frage = barzahlerFrage(v.barzahler);
    if (frage && bestaetigt !== 'ja' && bestaetigt !== frage) {
      throw Object.assign(new Error(frage === 'ja'
        ? 'Der Kunde ist Barzahler. Die Übergabe an Lexware muss ausdrücklich bestätigt werden.'
        : 'Ob der Kunde Barzahler ist, ist gerade nicht feststellbar. Die Übergabe an Lexware muss ausdrücklich bestätigt werden.'), { status: 409, code: 'barzahler_bestaetigen' });
    }

    const jetzt = new Date(uhr());
    if (!(await store.sperreSetzen(nummer, jetzt))) throw Object.assign(new Error('Die Übergabe läuft gerade oder ist schon erfolgt'), { status: 409, code: 'laeuft' });
    let lexwareId;
    try {
      const p = payload({ beleg: v.beleg, bestellung: v.bestellung, kontaktId: v.kontaktId, lineItems: v.lineItems });
      const vorgaenger = v.bestellung?.lexware_voucher_id || null; // Auftragsbestätigung aus dem Shop, falls angelegt
      let neu;
      try {
        neu = await lexware.createVoucher('deliverynote', p, { vorgaenger });
      } catch (err) {
        if (!vorgaenger || err.status !== 406) throw err;
        neu = await lexware.createVoucher('deliverynote', p);   // Verknüpfung mit der AB nicht erlaubt: ohne anlegen
      }
      lexwareId = neu?.id;
      if (!lexwareId) throw new Error('Lexware hat keine ID zurückgegeben');
      await store.uebergabeSpeichern(nummer, { id: lexwareId, am: new Date(uhr()), von, barzahler: frage });
    } catch (err) {
      await store.fehlerSpeichern(nummer, String(err.message || err).slice(0, 500), new Date(uhr())).catch(() => {});
      await store.sperreLoesen(nummer).catch(() => {});
      throw Object.assign(err, { status: 502, code: 'lexware_fehler' });
    }

    // Shop-Bestellung auf fertig (Entscheidung 8). /done schaltet um, deshalb vorher lesen.
    if (!v.bestellung) return { lexwareId, bestellung: 'keine' };
    try {
      const aktuell = await shop.bestellung(v.bestellung.id);
      if (aktuell?.done) { await store.bestellungSpeichern(nummer, { am: new Date(uhr()) }); return { lexwareId, bestellung: 'war_fertig' }; }
      if (aktuell?.status === 'cancelled') { await store.bestellungSpeichern(nummer, { fehler: 'Bestellung im Shop storniert, nicht auf fertig gesetzt' }); return { lexwareId, bestellung: 'fehler', hinweis: 'Bestellung im Shop storniert' }; }
      const r = await shop.bestellungFertig(v.bestellung.id);
      if (r?.done !== true) throw new Error('Der Shop meldet die Bestellung nicht als fertig');
      await store.bestellungSpeichern(nummer, { am: new Date(uhr()) });
      return { lexwareId, bestellung: 'fertig' };
    } catch (err) {
      const text = `Shop-Bestellung nicht auf fertig gesetzt: ${err.message}`.slice(0, 300);
      await store.bestellungSpeichern(nummer, { fehler: text }).catch(() => {});
      return { lexwareId, bestellung: 'fehler', hinweis: text };
    }
  }

  return { vorbereiten, uebergeben };
}

module.exports = {
  istAbholung, abgleich, baueZeilen, texte, payload, belegSperren, lexwareDatum, shopNummer, erstelleLieferscheinDienst, SPERRE_MS };
