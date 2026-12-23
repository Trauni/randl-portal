/**
 * Warenwirtschaft (#682, PR 2): Abgleich der Fahrer-Belege gegen das Lagerjournal. Reine Funktionen ohne Datenbank.
 *
 * Prinzip „Soll gegen Ist je Quelle“ (HANDOFF-682, 6.3): Aus dem heutigen Stand eines Belegs wird gerechnet, welche
 * Bewegungen er im Journal haben müsste (Soll). Ist sind die Zeilen mit quelle = 'beleg' und quelle_ref = Belegnummer.
 * Gebucht wird nur die Differenz. Stimmt alles, passiert nichts; Korrektur (#669) und Storno gleichen sich von selbst aus.
 *
 * Soll je Beleg (Mengen: geliefert_korr vor geliefert, leergut_korr vor leergut; storniert = alles null):
 *   LS  voll minus am Fahrzeug der Tour, Leergut plus am Fahrzeug, „Beim Kunden“ plus geliefert und minus Leergut
 *   BV  Barverkauf am Lager: voll minus am Lagerort des Lager-Tablets (sonst Standard-Lager), Leergut plus dort, nichts beim Kunden
 *   BV  Quittung von der Tour (#736): wie LS am Fahrzeug der Tour, aber nichts beim Kunden
 *   Beleg vom PC (#724): wie LS und BV, aber am Lagerort, der beim Erfassen gewählt wurde
 *
 * „Beim Kunden“ zählt Flaschen: am Leergut-Artikel (Pfandartikel, ohne Pfandartikel die Füllung selbst), Zustand „leer“,
 * mit Kundennummer. So ergibt die Summe je Kunde und Pfandartikel sein Flaschenkonto (#517) und passt zu „Beim Füllen“.
 * Nur Füllungen mit Flasche (Pfand- oder Nutzungsflasche) und Pfandartikel selbst zählen dort.
 */
const { fuehrtBestand, leergutArtikelNr } = require('./wawiRegeln');

const runde = (n) => Math.round(n * 100) / 100;
const zahl = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v));
/** Fahrzeugtext vergleichbar machen: „RO-DR 101“ = „ro dr101“. */
const fahrzeugSchluessel = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9ÄÖÜ]/g, '');
const schluessel = (z) => `${z.artikelId}|${z.lagerOrtId}|${z.zustand}|${z.kundeNr || ''}`;

/** Vermerk am Beleg: Der Lagerort wurde nach dem Beleg gezählt, dort wird nichts mehr gebucht. */
const vorZaehlung = (ort) => `vor der Zählung von ${ort.name}, dort schon enthalten`;

/** Quittung von der Tour (#558): BV mit Tour oder von einem Fahrer-Gerät. Alle anderen BV sind Barverkäufe am Lager oder PC. */
const istTourQuittung = (b) => b.belegart === 'BV' && Boolean(b.tour_id || (b.geraet_rolle && !['lager', 'buero'].includes(b.geraet_rolle)));

/**
 * Bis #736 wurden Quittungen von der Tour am Lagerort des Tablets oder am Standard-Lager abgebucht. Steht eine noch dort,
 * bleibt sie dort: Beide Lager können seither gezählt sein, ein Umbuchen verfälschte die Zählung. Die Rückladung lässt
 * genau diese Quittungen aus (wawiTourRegeln.js), so gehen Beleg und Tour immer vom selben Ort aus.
 * Dasselbe gilt, wenn sie damals ohne Buchung abgehakt wurde, weil das Lager inzwischen gezählt war.
 * ist: Journalzeilen des Belegs [{ lager_ort_id, menge }], grund: letzter Vermerk am Beleg-Abgleich
 * @returns der alte Lagerort, sonst null
 */
function alterOrtDerQuittung(beleg, ist, kontext, grund = null) {
  if (!istTourQuittung(beleg)) return null;
  const gebucht = (ist || []).filter((r) => zahl(r.menge));
  const orte = [...(kontext.orteNachId?.values() || [])].filter((o) => o.art !== 'fahrzeug');
  if (gebucht.length) return orte.find((o) => gebucht.some((r) => Number(r.lager_ort_id) === Number(o.id))) || null;
  return orte.find((o) => String(grund || '').includes(vorZaehlung(o))) || null;
}

/** Lagerort eines Belegs, oder ein Grund, warum es keinen gibt. */
function ortVonBeleg(beleg, kontext) {
  if (beleg.lager_ort_id) {                               // Beleg vom PC (#724): Lagerort beim Erfassen gewählt
    const ort = kontext.orteNachId?.get(Number(beleg.lager_ort_id));
    return ort ? { ort } : { grund: 'Der gewählte Lagerort existiert nicht mehr' };
  }
  if (beleg.belegart === 'BV' && !istTourQuittung(beleg)) {
    const ort = kontext.geraetOrte.get(Number(beleg.geraet_id)) || kontext.standardOrt || null;
    if (!ort) return { grund: 'Lager-Tablet keinem Lagerort zugeordnet und kein Standard-Lager gesetzt' };
    return { ort };
  }
  if (!beleg.tour_id) return { grund: `${beleg.belegart === 'BV' ? 'Quittung' : 'Lieferschein'} ohne Tour, also ohne Fahrzeug` };
  if (!String(beleg.fahrzeug || '').trim()) return { grund: 'Tour ohne Fahrzeug' };
  const ort = kontext.fahrzeugOrte.get(fahrzeugSchluessel(beleg.fahrzeug));
  if (!ort) return { grund: `Fahrzeug „${beleg.fahrzeug}“ ist keinem Lagerort zugeordnet` };
  return { ort };
}

/**
 * Soll eines Belegs.
 * beleg:      { ls_nummer, belegart, geraet_id, geraet_rolle, tour_id, fahrzeug, lager_ort_id, kunde_nr, storniert_am }
 * positionen: [{ artikel_nr, geliefert, leergut, geliefert_korr, leergut_korr }]
 * artikel:    { [artikel_nr]: Zeile aus gas_artikel mit id, typ, pfand_artikel_nr, kaufflasche_artikel_nr, bestand_fuehren }
 * kontext:    { fahrzeugOrte: Map(Fahrzeugschlüssel → Ort), geraetOrte: Map(geraet_id → Ort), orteNachId: Map(id → Ort), standardOrt, kundenOrt }
 * @returns { zeilen: [{ artikelId, artikelNr, lagerOrtId, zustand, menge, kundeNr }], grund, offen: [], ort }
 *   grund: Beleg wird übersprungen (es fehlt eine Zuordnung); offen: Positionen, die (noch) nicht gebucht werden können
 */
function sollAusBeleg(beleg, positionen, artikel, kontext) {
  if (beleg.storniert_am) return { zeilen: [], grund: null, offen: [], ort: null };
  const { ort, grund } = ortVonBeleg(beleg, kontext);
  if (grund) return { zeilen: [], grund, offen: [], ort: null };
  if (!ort.aktiv) return { zeilen: [], grund: `${ort.name} ist deaktiviert`, offen: [], ort };
  if (!ort.gezaehlt_am) return { zeilen: [], grund: `${ort.name} ist noch nicht gezählt (Anfangsinventur fehlt)`, offen: [], ort };

  const kunde = beleg.belegart === 'LS' && beleg.kunde_nr && kontext.kundenOrt?.aktiv ? kontext.kundenOrt : null;
  const summe = new Map();
  const plus = (a, ortId, zustand, menge, kundeNr = null) => {
    if (!menge) return;
    const z = { artikelId: a.id, artikelNr: a.artikel_nr, lagerOrtId: ortId, zustand, kundeNr, menge: 0 };
    const k = schluessel(z);
    const alt = summe.get(k) || z;
    alt.menge = runde(alt.menge + menge);
    summe.set(k, alt);
  };
  const offen = [];

  for (const p of positionen) {
    const nr = p.artikel_nr ? String(p.artikel_nr).trim() : '';
    if (!nr) continue;                                    // freie Position ohne Artikel: keine Bewegung
    const a = artikel[nr];
    if (!a) { offen.push(`Artikel ${nr} nicht im Stamm`); continue; }
    if (!fuehrtBestand(a)) continue;                      // Dienstleistung, Provision, „Bestand führen: nein“
    const g = zahl(p.geliefert_korr ?? p.geliefert);
    const l = zahl(p.leergut_korr ?? p.leergut);

    if (a.typ === 'F') {
      plus(a, ort.id, 'voll', -g);
      const leerNr = leergutArtikelNr(a);
      const leerA = artikel[leerNr];
      if (!leerA) { if (l || g) offen.push(`Pfandartikel ${leerNr} von ${nr} nicht im Stamm`); continue; }
      if (!fuehrtBestand(leerA)) continue;               // Pfand ohne Bestand: Leergut wird nicht gezählt
      plus(leerA, ort.id, 'leer', l);
      if (kunde && (a.pfand_artikel_nr || a.kaufflasche_artikel_nr)) plus(leerA, kunde.id, 'leer', g - l, String(beleg.kunde_nr));
    } else if (a.typ === 'P') {
      plus(a, ort.id, 'leer', l - g);
      if (kunde) plus(a, kunde.id, 'leer', g - l, String(beleg.kunde_nr));
    } else {
      plus(a, ort.id, 'stueck', -g);
    }
  }
  return { zeilen: [...summe.values()].filter((z) => z.menge), grund: null, offen, ort };
}

/**
 * Differenz Soll minus Ist je Artikel, Ort, Zustand, Kunde.
 * ist: [{ artikel_id, artikel_nr, lager_ort_id, zustand, kunde_nr, menge }] (Summen aus dem Journal)
 */
function differenz(soll, ist) {
  const m = new Map();
  for (const z of soll) m.set(schluessel(z), { ...z });
  for (const r of ist) {
    const z = { artikelId: Number(r.artikel_id), artikelNr: r.artikel_nr, lagerOrtId: Number(r.lager_ort_id), zustand: r.zustand, kundeNr: r.kunde_nr || null };
    const k = schluessel(z);
    const alt = m.get(k) || { ...z, menge: 0 };
    alt.menge = runde(alt.menge - zahl(r.menge));
    m.set(k, alt);
  }
  return [...m.values()].filter((z) => z.menge);
}

/**
 * Ein Beleg komplett: Soll, Regel „vor der Zählung“, Differenz, Art und Zeitpunkt der Buchung.
 * Wurde ein Lagerort nach dem Beleg gezählt und steht dort noch nichts aus diesem Beleg, ist der Beleg in der Zählung
 * schon enthalten: Dort wird nichts gebucht (beim Kunden schon, der wird nicht gezählt).
 * @returns { zeilen, stand: 'gebucht'|'teilweise'|'uebersprungen', grund, art, wirksamAm }
 */
function abgleichBeleg({ beleg, positionen, artikel, kontext, ist, jetzt = new Date() }) {
  const alt = alterOrtDerQuittung(beleg, ist, kontext, beleg.grund);
  const s = sollAusBeleg(alt ? { ...beleg, lager_ort_id: alt.id } : beleg, positionen, artikel, kontext);
  if (s.grund) return { zeilen: [], stand: 'uebersprungen', grund: s.grund, art: null, wirksamAm: null };

  const hinweise = [...s.offen];
  let soll = s.zeilen;
  const istOrte = new Set(ist.filter((r) => zahl(r.menge)).map((r) => Number(r.lager_ort_id)));
  const erstellt = new Date(beleg.erstellt_am);
  if (s.ort && s.ort.gezaehlt_am && erstellt < new Date(s.ort.gezaehlt_am) && !istOrte.has(s.ort.id)) {
    soll = soll.filter((z) => z.lagerOrtId !== s.ort.id);
    hinweise.push(vorZaehlung(s.ort));
  }
  const zeilen = differenz(soll, ist);
  const schonGebucht = ist.some((r) => zahl(r.menge));
  return {
    zeilen,
    stand: s.offen.length ? 'teilweise' : 'gebucht',
    grund: hinweise.length ? hinweise.join('; ') : null,
    art: schonGebucht ? 'korrektur' : 'abgang',
    // Erste Buchung zur Zeit des Belegs, Nachträge zur Zeit von Storno oder Korrektur
    wirksamAm: schonGebucht ? (beleg.storniert_am || beleg.korrigiert_am || jetzt) : beleg.erstellt_am,
  };
}

/** Lagerorte für den Abgleich aufbereiten (aus den Zeilen von lager_ort). */
function kontextAus(orte, { standardLagerId = '' } = {}) {
  const fahrzeugOrte = new Map();
  const geraetOrte = new Map();
  for (const o of orte) {
    if (o.art === 'fahrzeug' && o.fahrzeug) fahrzeugOrte.set(fahrzeugSchluessel(o.fahrzeug), o);
    if (o.geraet_id) geraetOrte.set(Number(o.geraet_id), o);
  }
  const standardOrt = standardLagerId ? orte.find((o) => String(o.id) === String(standardLagerId)) || null : null;
  const kundenOrt = orte.find((o) => o.schluessel === 'beim-kunden') || null;
  const orteNachId = new Map(orte.map((o) => [Number(o.id), o]));
  return { fahrzeugOrte, geraetOrte, orteNachId, standardOrt, kundenOrt };
}

module.exports = { alterOrtDerQuittung, sollAusBeleg, differenz, abgleichBeleg, kontextAus, fahrzeugSchluessel };
