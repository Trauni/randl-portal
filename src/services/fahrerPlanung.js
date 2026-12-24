/**
 * Tourplanung im Büro (#518): Fachregeln ohne Datenbank.
 * Statuswechsel, Auswahl offener Bestellungen und Umbau Bestellung → Stopp.
 */
const { FahrerFehler } = require('./fahrerKrypto');

/** Erlaubte Statuswechsel durch das Büro. unterwegs → beendet ist „Tour im Büro beenden“. Start/Ende am Tablet kommen aus den Ereignissen. */
const BUERO_WECHSEL = {
  freigeben: { von: ['entwurf'], nach: 'freigegeben' },
  zurueck: { von: ['freigegeben'], nach: 'entwurf' },
  stornieren: { von: ['entwurf', 'freigegeben', 'unterwegs'], nach: 'storniert' },
  beenden: { von: ['unterwegs'], nach: 'beendet' },
};

function wechsel(aktion, tour) {
  const w = BUERO_WECHSEL[aktion];
  if (!w) throw new FahrerFehler(400, 'ungueltig', `Unbekannte Aktion ${aktion}`);
  if (!w.von.includes(tour.status)) {
    throw new FahrerFehler(409, 'status_unpassend', `Tour ist „${tour.status}“, ${aktion} geht nur aus: ${w.von.join(', ')}`);
  }
  return w.nach;
}

/** Freigeben nur mit Fahrzeug und Ladebasis (#727): Ohne sie bucht die Warenwirtschaft Ladung und Lieferscheine der Tour nicht. */
function pruefeFreigabe(tour) {
  const fahrzeug = !!String(tour.fahrzeug || '').trim();
  const ladebasis = tour.ladebasis_id != null;
  if (fahrzeug && ladebasis) return;
  const fehlt = !fahrzeug && !ladebasis ? 'Fahrzeug und Ladebasis fehlen' : fahrzeug ? 'Ladebasis fehlt' : 'Fahrzeug fehlt';
  throw new FahrerFehler(422, fahrzeug ? 'ladebasis_fehlt' : 'fahrzeug_fehlt', `Tour kann nicht freigegeben werden: ${fehlt}. Bitte im Tourkopf auswählen und speichern`);
}

/** Fahrzeug nachtragen (#727): nur an einer gestarteten Tour, die noch keins hat. Davor geht es im Tourkopf. */
function pruefeFahrzeugNachtrag(tour) {
  if (!['unterwegs', 'beendet'].includes(tour.status)) throw new FahrerFehler(409, 'status_unpassend', `Tour ist „${tour.status}“, ein Fahrzeug nachtragen geht nur unterwegs oder beendet`);
  if (String(tour.fahrzeug || '').trim()) throw new FahrerFehler(409, 'fahrzeug_vorhanden', `Die Tour hat schon das Fahrzeug „${tour.fahrzeug}“`);
}

/** Stopps ändern, hinzufügen, entfernen und sortieren geht nur im Entwurf; danach ist die Tour gesperrt. */
function pruefeBearbeitbar(tour) {
  if (tour.status !== 'entwurf') throw new FahrerFehler(409, 'tour_gesperrt', `Tour ist „${tour.status}“ und nicht mehr änderbar (erst zurück in den Entwurf)`);
}

/**
 * Löschen nur bei leerer oder stornierter Tour, und nie mit Belegen (#625, Entscheidung Klaus 09.12.2026):
 * Eine Tour mit Belegen lässt sich nur stornieren, sonst blieben Belege ohne Tour zurück.
 */
function pruefeLoeschbar(tour, anzahlStopps, anzahlBelege = 0, anzahlTausche = 0) {
  if (anzahlBelege > 0) {
    throw new FahrerFehler(409, 'tour_hat_belege', `Die Tour hat ${anzahlBelege === 1 ? 'einen Beleg' : `${anzahlBelege} Belege`} und lässt sich nur stornieren, nicht löschen`);
  }
  if (anzahlTausche > 0) throw new FahrerFehler(409, 'tour_hat_tausch', 'Auf der Tour wurden Defekte getauscht, sie lässt sich nur stornieren, nicht löschen');
  if (tour.status === 'storniert' || anzahlStopps === 0) return;
  throw new FahrerFehler(409, 'tour_nicht_loeschbar', 'Nur leere oder stornierte Touren können entfernt werden');
}

/** Begründung beim Storno (#625): Pflicht, mindestens ein paar Zeichen, höchstens 500. */
function stornoGrund(wert) {
  const g = String(wert ?? '').replace(/\s+/g, ' ').trim();
  if (g.length < 3) throw new FahrerFehler(400, 'grund_fehlt', 'Bitte eine Begründung für den Storno angeben');
  return g.slice(0, 500);
}

/**
 * Ist eine Bestellung offen? Die eine Regel für Disposition, Reservierung und damit auch den Bestellvorschlag (#732).
 * Nicht offen: storniert, in einer Tour, von Hand als „ausgeliefert“ vermerkt oder vor dem Stichtag angelegt.
 * done und ser_status aus dem Shop entscheiden nichts: Jede Bestellung geht an SER, und sobald SER sie annimmt, steht sie
 * im Shop auf done, ohne dass etwas ausgeliefert ist. Von SER abgelehnte tragen in der Auswahl eine Warnung.
 * abMs: Stichtag „Bestellungen ab“ (Einstellung bestellungen_ab); ältere Bestellungen gelten als erledigt.
 * Ohne lesbare Anlagezeit bleibt eine Bestellung offen, damit nichts still verschwindet.
 * vermerke: Map(Bestell-ID → { vermerk: 'ausgeliefert' | 'offen' }), von Hand gesetzt; geht vor dem Stichtag.
 */
function istOffen(bestellung, belegteIds, { abMs = null, vermerke = null } = {}) {
  if (bestellung.status === 'cancelled' || belegteIds.has(String(bestellung.id))) return false;
  const vermerk = vermerke?.get(String(bestellung.id))?.vermerk;
  if (vermerk) return vermerk === 'offen';
  if (abMs != null) {
    const angelegt = Date.parse(bestellung.created_at || '');
    if (Number.isFinite(angelegt) && angelegt < abMs) return false;
  }
  return true;
}

/**
 * Vermerke für istOffen und dispoStatus: von Hand gesetzte, dazu Bestellungen mit gültigem Beleg vom PC (#724). Der Beleg geht
 * vor: Die Ware ist raus. Nach dem Storno fällt er hier weg und die Bestellung ist wieder offen.
 * vermerkRows: [{ bestell_id, vermerk, von, am }]; belegRows: [{ bestell_id, ls_nummer, verkaeufer, erstellt_am }]
 */
function vermerkeAus(vermerkRows, belegRows = []) {
  const m = new Map(vermerkRows.map((r) => [String(r.bestell_id), { vermerk: r.vermerk, von: r.von, am: r.am }]));
  for (const b of belegRows) m.set(String(b.bestell_id), { vermerk: 'ausgeliefert', von: b.verkaeufer || null, am: b.erstellt_am, beleg: b.ls_nummer });
  return m;
}

/**
 * Stand einer Bestellung in der Disposition, für die Seite Bestellungen.
 * touren: Map(Bestell-ID → { id, bezeichnung, datum }) der Touren, in denen Bestellungen stecken; opts wie istOffen.
 * @returns {{ status: 'offen'|'tour'|'ausgeliefert'|'nicht_offen', tour?, grund?, von?, am?, beleg? } | null}  null = storniert
 */
function dispoStatus(bestellung, touren, opts = {}) {
  if (bestellung.status === 'cancelled') return null;
  const id = String(bestellung.id);
  const v = opts.vermerke?.get(id);
  // Beleg vom PC und Tour zugleich: Das Tablet hat eine Lieferung nachgereicht (#544), das Büro muss es sehen
  if (touren.has(id)) return { status: 'tour', tour: touren.get(id), ...(v?.beleg ? { beleg: v.beleg } : {}) };
  if (v?.vermerk === 'ausgeliefert') return { status: 'ausgeliefert', von: v.von || null, am: v.am ? new Date(v.am).toISOString() : null, ...(v.beleg ? { beleg: v.beleg } : {}) };
  if (istOffen(bestellung, touren, opts)) return { status: 'offen' };
  return { status: 'nicht_offen', grund: 'vor dem Stichtag' };
}

/**
 * SER-Produktnummer wie im Shop (ser-xml.js): UUID als product_id → articleNumber, Lexware-Präfix „RG-“ entfällt
 * („RG-7801200“ → „7801200“). Der Artikelstamm folgt der SER-Vorgabe, also ohne Präfix.
 */
const LEXWARE_PREFIX = process.env.ARTICLE_PREFIX || 'RG-';
function artikelNr(position) {
  const roh = position.product_id || position.productId || position.prodnr || position.id;
  const istUuid = roh && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(roh));
  const nr = istUuid ? position.articleNumber || roh : roh;
  if (nr == null || nr === '') return null;
  const s = String(nr);
  const ohne = s.startsWith(LEXWARE_PREFIX) ? s.slice(LEXWARE_PREFIX.length) : s;
  return ohne || null;
}

const WARN_SER = new Set(['err', 'upload_error']);

/** Anzeige für die Auswahlliste im Büro. */
function bestellAnsicht(b) {
  const positionen = Array.isArray(b.items) ? b.items : [];
  return {
    id: String(b.id),
    kundeNr: b.lexware_customer_number || b.customer_number || null,
    kundeName: b.customer_name || null,
    adresse: lieferadresse(b),
    lieferzeit: lieferzeit(b),
    hinweis: b.delivery_note || null,
    positionen: positionen.map((p) => ({ artikelNr: artikelNr(p), name: p.name || p.title || null, menge: Number(p.quantity ?? p.voll ?? 0), leer: Number(p.emptyReturn ?? p.leer ?? 0) })),
    serStatus: b.ser_status || null,
    serAbgelehnt: WARN_SER.has(b.ser_status),
    herkunft: String(b.delivery_note || '').startsWith('[Mobile]') ? 'mobile' : 'shop',
    angelegt: b.created_at || null,
  };
}

/**
 * Lieferadresse in dieser Reihenfolge: abweichende Lieferadresse der Bestellung (delivery_address_id),
 * Lieferadresse am Kundenstamm (shipping_*), Hauptadresse des Kunden (billing_*), PLZ/Ort an der Bestellung.
 * b.kunde ist die Kundenzeile aus der Shop-API (wird in der Route nachgeladen); ohne sie bleibt nur, was an der Bestellung steht.
 */
function zeile(strasse, plz, ort) {
  return [String(strasse || '').trim(), [plz, ort].filter(Boolean).join(' ').trim()].filter(Boolean).join(', ') || null;
}

function lieferadresse(b) {
  const k = b.kunde || {};
  return zeile(b.delivery_strasse, b.delivery_plz, b.delivery_ort)
    || (k.shipping_street ? zeile(k.shipping_street, k.shipping_zip, k.shipping_city) : null)
    || zeile(k.billing_street, k.billing_zip, k.billing_city)
    || zeile(null, b.billing_zip, b.billing_city);
}

function lieferzeit(b) {
  const von = b.delivery_time_from ? String(b.delivery_time_from).slice(0, 5) : '';
  const bis = b.delivery_time_to ? String(b.delivery_time_to).slice(0, 5) : '';
  if (von && bis) return `${von}–${bis} Uhr`;
  if (bis) return `bis ${bis} Uhr`;
  if (von) return `ab ${von} Uhr`;
  return null;
}

/**
 * Bestellung → Stopp samt Positionen. Kundendaten werden kopiert. Ändert sich die Bestellung danach, gleicht
 * fahrerBestellAbgleich.js den Stopp ab, solange die Tour noch nicht unterwegs ist.
 * Wirft, wenn Kunde oder Position keine Nummer hat; das Büro soll das sehen, statt dass etwas still fehlt.
 */
function stoppAusBestellung(b) {
  const a = bestellAnsicht(b);
  if (!a.kundeNr) throw new FahrerFehler(422, 'kunde_ohne_nummer', `Bestellung ${a.id}: Kunde hat keine Kundennummer`);
  // leergut: bestelltes Leergut (#614), null = in der Bestellung nicht angegeben (App nimmt dann Tausch 1:1)
  const positionen = (Array.isArray(b.items) ? b.items : []).map((p) => ({ artikelNr: artikelNr(p), soll: Number(p.quantity ?? p.voll ?? 0), leergut: leergutAus(p) }));
  if (!positionen.length) throw new FahrerFehler(422, 'bestellung_leer', `Bestellung ${a.id} hat keine Positionen`);
  const ohneNr = positionen.find((p) => !p.artikelNr);
  if (ohneNr) throw new FahrerFehler(422, 'position_ohne_artikel', `Bestellung ${a.id}: Position ohne Artikelnummer`);
  return {
    bestellId: a.id,
    auftragRef: `B-${a.id.slice(0, 8)}`,
    kundeNr: a.kundeNr,
    kundeName: a.kundeName || a.kundeNr,
    kundeAdresse: a.adresse,
    hinweise: a.hinweis ? a.hinweis.replace(/^\[Mobile\]\s*/, '').slice(0, 500) : null,
    lieferzeit: a.lieferzeit,
    // 0 Vollgut bleibt drin, wenn Leergut abgeholt wird (#614); nur ganz leere Positionen fallen weg
    positionen: positionen.filter((p) => p.soll > 0 || p.leergut > 0),
  };
}

/** Bestelltes Leergut einer Position: Zahl, oder null, wenn die Bestellung keins angibt. */
function leergutAus(p) {
  const roh = p.emptyReturn ?? p.leer;
  if (roh == null || roh === '') return null;
  const n = Number(roh);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// ── Bestellung nach dem Einplanen geändert ──
// Der Stopp ist eine Kopie der Bestellung. Diese Funktionen rechnen aus, was sich am Stopp ändern muss, damit er wieder passt.

const gleich = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const zahlOderNull = (v) => (v == null || v === '' ? null : Number(v));

/** Mengen je Artikel: Map(artikelNr → { soll, leergut }); leergut null = nicht angegeben. */
function mengenJeArtikel(positionen) {
  const m = new Map();
  for (const p of positionen || []) {
    const x = m.get(p.artikelNr) || { soll: 0, leergut: null };
    x.soll += Number(p.soll) || 0;
    const l = zahlOderNull(p.leergut);
    if (l != null) x.leergut = (x.leergut || 0) + l;
    m.set(p.artikelNr, x);
  }
  return m;
}

/** Artikelnamen aus den Positionen einer Bestellung: { [artikelNr]: Name }. */
function namenAusBestellung(b) {
  return Object.fromEntries((Array.isArray(b?.items) ? b.items : []).map((p) => [artikelNr(p), p.productName || p.name || p.title]).filter(([nr, name]) => nr && name));
}

/** Unterschiede der Mengen als Text, z. B. „Propan 11 kg: 4 → 6“. Leer = gleich. */
function mengenUnterschiede(alt, neu, namen = {}) {
  const a = mengenJeArtikel(alt); const n = mengenJeArtikel(neu);
  const texte = [];
  for (const nr of new Set([...a.keys(), ...n.keys()])) {
    const name = namen[nr] || nr;
    const x = a.get(nr); const y = n.get(nr);
    if (!x) { texte.push(`neu: ${y.soll} ${name}${y.leergut ? `, Leergut ${y.leergut}` : ''}`); continue; }
    if (!y) { texte.push(`entfällt: ${name}`); continue; }
    const teile = [];
    if (x.soll !== y.soll) teile.push(`${x.soll} → ${y.soll}`);
    if (x.leergut !== y.leergut) teile.push(`Leergut ${x.leergut ?? 'offen'} → ${y.leergut ?? 'offen'}`);
    if (teile.length) texte.push(`${name}: ${teile.join(', ')}`);
  }
  return texte;
}

const TEXTFELDER = [
  { feld: 'lieferzeit', spalte: 'lieferzeit', name: 'Lieferzeit' },
  { feld: 'hinweise', spalte: 'hinweise', name: 'Hinweis' },
  { feld: 'kundeAdresse', spalte: 'kunde_adresse', name: 'Adresse' },
];

/** Neue Werte des Stopps samt Liste der Unterschiede. nimm(feld) sagt, ob das Textfeld aus der Bestellung kommt. */
function stoppWerte(stopp, neu, namen, nimm) {
  if (!neu.positionen.length) throw new FahrerFehler(422, 'bestellung_leer', 'Bestellung hat keine Mengen mehr');
  const werte = { positionen: neu.positionen };
  const aenderungen = mengenUnterschiede(stopp.positionen, neu.positionen, namen);
  for (const { feld, spalte, name } of TEXTFELDER) {
    werte[feld] = nimm(feld) ? neu[feld] : stopp[spalte] ?? null;
    if (!gleich(werte[feld], stopp[spalte])) aenderungen.push(werte[feld] ? `${name}: ${werte[feld]}` : `${name} entfernt`);
  }
  return { werte, aenderungen };
}

/**
 * Bestellung wurde gespeichert: Was ändert sich am Stopp?
 * Mengen kommen immer aus der Bestellung (im Stopp lassen sie sich nicht ändern). Lieferzeit, Hinweis und Adresse nur,
 * wenn sie sich in der Bestellung geändert haben: Von Hand im Stopp Nachgetragenes (#579) bleibt sonst stehen.
 */
function stoppNachAenderung(stopp, vorher, nachher) {
  const neu = stoppAusBestellung(nachher);
  let alt = neu;
  try { if (vorher) alt = stoppAusBestellung(vorher); } catch (err) { if (!(err instanceof FahrerFehler)) throw err; }
  return stoppWerte(stopp, neu, { ...namenAusBestellung(vorher), ...namenAusBestellung(nachher) }, (feld) => !gleich(alt[feld], neu[feld]));
}

/**
 * Passt ein Stopp noch zu seiner Bestellung? Für Bestellungen, deren früherer Stand nicht bekannt ist.
 * Texte zählen nur, wenn die Bestellung einen hat (Standardwerte aus Vorlagen bleiben), die Adresse nur bei eigener
 * Lieferadresse der Bestellung. null = passt, sonst { storniert } oder { werte, aenderungen }.
 */
function stoppAbweichung(stopp, bestellung) {
  if (bestellung.status === 'cancelled') return { storniert: true, aenderungen: ['Bestellung ist storniert'] };
  try {
    const neu = stoppAusBestellung(bestellung);
    const r = stoppWerte(stopp, neu, namenAusBestellung(bestellung), (feld) => !!neu[feld] && (feld !== 'kundeAdresse' || !!bestellung.delivery_strasse));
    return r.aenderungen.length ? r : null;
  } catch (err) {
    if (err instanceof FahrerFehler) return null;
    throw err;
  }
}

/** Kunde aus dem Shop für die Suche in Vorlagen. Ohne Kundennummer ist er nicht wählbar (Stopps brauchen sie). */
function kundeAnsicht(c) {
  const kundeNr = c.lexware_customer_number || c.customer_number || null;
  if (!kundeNr) return null;
  const name = c.name || c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || kundeNr;
  return { kundeNr: String(kundeNr), kundeName: name, ort: [c.billing_zip, c.billing_city].filter(Boolean).join(' ') || null };
}

/** Vorlage aus den Stopps einer Tour: ein Eintrag je Kunde in der Reihenfolge des ersten Stopps. */
function vorlageKundenAusStopps(stopps) {
  const gesehen = new Set();
  const kunden = [];
  for (const s of stopps) {
    if (gesehen.has(s.kunde_nr)) continue;
    gesehen.add(s.kunde_nr);
    kunden.push({ kundeNr: s.kunde_nr, kundeName: s.kunde_name, lieferzeit: s.lieferzeit || null, hinweise: s.hinweise || null });
  }
  return kunden;
}

const nachAlter = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''));

/**
 * Stopps für eine Tour aus Vorlage + offenen Bestellungen. Je offener Bestellung eines Stammkunden ein Stopp,
 * Kunden in Vorlagenreihenfolge, mehrere Bestellungen eines Kunden nach Alter. Werte der Bestellung gehen vor
 * den Standardwerten der Vorlage. Kunden ohne offene Bestellung und nicht baubare Bestellungen werden gemeldet, nicht still ausgelassen.
 */
function stoppsAusVorlage(vorlageKunden, offeneBestellungen) {
  const stopps = [];
  const ohneBestellung = [];
  const fehler = [];
  for (const k of vorlageKunden) {
    const passende = offeneBestellungen.filter((b) => bestellAnsicht(b).kundeNr === k.kunde_nr).sort(nachAlter);
    if (!passende.length) { ohneBestellung.push({ kundeNr: k.kunde_nr, kundeName: k.kunde_name }); continue; }
    for (const b of passende) {
      try {
        const st = stoppAusBestellung(b);
        stopps.push({ ...st, lieferzeit: st.lieferzeit || k.lieferzeit || null, hinweise: st.hinweise || k.hinweise || null });
      } catch (err) {
        if (!(err instanceof FahrerFehler)) throw err;
        fehler.push({ bestellId: String(b.id), kundeNr: k.kunde_nr, grund: err.message });
      }
    }
  }
  return { stopps, ohneBestellung, fehler };
}

/** Stichtag „Bestellungen ab“: Text „JJJJ-MM-TTTHH:MM“ in deutscher Zeit. */
const AB_FORMAT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Versatz der deutschen Zeit gegen UTC zum Zeitpunkt ms, in Millisekunden. */
function berlinVersatz(ms) {
  const t = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+t.year, +t.month - 1, +t.day, +t.hour, +t.minute, +t.second) - Math.floor(ms / 1000) * 1000;
}

/** „2026-12-15T00:00“ (deutsche Zeit) → Millisekunden; leer oder falsch → null. */
function abMs(wert) {
  const m = AB_FORMAT.exec(String(wert || '').trim());
  if (!m) return null;
  const lokal = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const erst = lokal - berlinVersatz(lokal);
  return lokal - berlinVersatz(erst);
}

module.exports = {
  AB_FORMAT, abMs, stoppNachAenderung, stoppAbweichung,
  stornoGrund, lieferadresse, kundeAnsicht, vorlageKundenAusStopps, stoppsAusVorlage, wechsel, pruefeFreigabe, pruefeFahrzeugNachtrag, pruefeBearbeitbar, pruefeLoeschbar, istOffen, vermerkeAus, dispoStatus, artikelNr, bestellAnsicht, stoppAusBestellung };
