/**
 * Warenwirtschaft (#682): Rechenregeln ohne Datenbank.
 *
 * Leitlinie: Der Bestand ist die Summe der Buchungen (lager_bewegung). Diese Datei entscheidet,
 * welche Zeilen eine Buchung von Hand ergibt; sie schreibt nichts.
 *
 * Zustände (HANDOFF-682, 5.3):
 *   voll    an der Füllung (Typ F)
 *   leer    am Pfandartikel der Füllung, ohne Pfandartikel an der Füllung selbst (Regel #645 wie in der Ladeliste);
 *           ein Pfandartikel (Typ P) selbst hat nur „leer“
 *   defekt  kaputte Flasche, an der Füllung (#734): nie verkaufbar, nie Leergut
 *   stueck  alles ohne Flaschenkreislauf (Nutzung S, Zubehör Z, später Material und Mietartikel)
 */

// Typen mit Bestand, wenn am Artikel nichts entschieden ist (Standard; änderbar in den Einstellungen, Schalter bestand_typen).
const TYPEN_MIT_BESTAND = new Set(['F', 'P', 'S', 'Z']);
// Artikeltypen, die die Einstellung kennt
const BESTAND_TYPEN = ['F', 'P', 'S', 'Z', 'V', 'D'];
let typenMitBestand = TYPEN_MIT_BESTAND;

/** Text „F,P,S,Z“ aus der Einstellung in ein Set; leerer Text = kein Typ. Unbekannte Buchstaben fallen weg. */
const typenAusText = (t) => new Set(String(t ?? '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => BESTAND_TYPEN.includes(x)));

/** Wirksame Typen setzen (aus wawiLager.schalter(), bei jedem Lesen der Schalter). null/undefined = Standard. */
function setzeTypenMitBestand(text) {
  typenMitBestand = text == null ? TYPEN_MIT_BESTAND : typenAusText(text);
}

/**
 * Einzige Stelle, die beantwortet, ob ein Artikel Bestand führt. bestand_fuehren: 1, 0 oder leer (= Regel nach Typ,
 * Typen aus der Einstellung „Bestand führen je Typ“).
 */
function fuehrtBestand(a) {
  if (!a) return false;
  const v = a.bestand_fuehren;
  if (v === 1 || v === '1' || v === true) return true;
  if (v === 0 || v === '0' || v === false) return false;
  return typenMitBestand.has(a.typ);
}

/** Artikelnummer, an der das Leergut einer Füllung geführt wird (#645): Pfandartikel, sonst die Füllung selbst. */
const leergutArtikelNr = (a) => a.pfand_artikel_nr || a.artikel_nr;

/** Welche Zustände ein Artikel selbst führt (für Inventur und Bestandsanzeige). */
function zustaendeVon(a) {
  if (a.typ === 'F') return a.pfand_artikel_nr ? ['voll'] : ['voll', 'leer'];
  if (a.typ === 'P') return ['leer'];
  return ['stueck'];
}

/** Defekte Flaschen (#734) gibt es nur an Füllungen; auch dann, wenn Pfand keinen Bestand führt. */
const kannDefekt = (a) => a?.typ === 'F';

/** Tausch defekt (#734) an einem Ort: volle gehen ab, defekte kommen dazu. Die Mengen sind unabhängig. */
const tauschMengen = (voll, defekt) => [['voll', -voll], ['defekt', defekt]].filter(([, m]) => m);

// Lagerorte: wer hat einen eigenen, gezählten Bestand
const ORT_ARTEN = ['lager', 'aussenlager', 'fahrzeug', 'lieferant', 'zaehler'];
const ORT_MIT_BESTAND = new Set(['lager', 'aussenlager', 'fahrzeug']);
const hatBestand = (ort) => ORT_MIT_BESTAND.has(ort.art);
/** Ein Ort mit eigenem Bestand braucht eine Anfangsinventur, bevor dort etwas anderes gebucht wird. */
const brauchtZaehlung = (ort) => hatBestand(ort) && !ort.gezaehlt_am;

// Arten, die in PR 1 von Hand gebucht werden (Eigenverbrauch und Schwund folgen mit PR 6)
const ARTEN_HAND = {
  eingang: { name: 'Wareneingang', recht: 'lager.buchen' },
  abgang: { name: 'Abgang', recht: 'lager.buchen' },
  umlagerung: { name: 'Umlagerung', recht: 'lager.buchen' },
  inventur: { name: 'Inventur', recht: 'lager.inventur' },
  eigenverbrauch: { name: 'Eigenverbrauch', recht: 'lager.entnahme' }, // PR 6
  schwund: { name: 'Schwund und Defekt', recht: 'lager.buchen' }, // PR 6
  tausch: { name: 'Tausch defekt', recht: 'lager.buchen' }, // #734
  anlieferant: { name: 'Defekte an Lieferant', recht: 'lager.buchen', journalArt: 'abgang' }, // #734
};

/** Bereiche, denen ein Eigenverbrauch zugerechnet wird (HANDOFF 7, Eigenverbrauch am Handy). */
const BEREICHE = { zeltverleih: 'Zeltverleih', maschinenbau: 'Maschinenbau', gashandel: 'Gashandel', verwaltung: 'Verwaltung' };

class WawiFehler extends Error {
  constructor(meldung) { super(meldung); this.status = 400; }
}

/** Menge aus der Eingabe: leer = 0, sonst Zahl ≥ 0 mit höchstens zwei Nachkommastellen. */
function menge(v, feld) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 99999) throw new WawiFehler(`${feld}: Zahl zwischen 0 und 99999 erwartet`);
  if (Math.round(n * 100) !== n * 100) throw new WawiFehler(`${feld}: höchstens zwei Nachkommastellen`);
  return n;
}

const runde = (n) => Math.round(n * 100) / 100;

/**
 * Zeilen einer Buchung von Hand (ohne Inventur).
 * eingabe: { art, lagerOrtId, vonOrtId, nachOrtId, positionen: [{ artikelNr, menge1, menge2 }] }
 *   menge1 = voll (bzw. Stück), menge2 = Leergut
 *   Defekte (#734): beim Tausch menge2, an den Lieferanten menge1, bei der Umlagerung menge3 (von → nach)
 * artikel: { [artikel_nr]: Zeile aus gas_artikel mit id, typ, pfand_artikel_nr, bestand_fuehren }
 * orte:    { [id]: Zeile aus lager_ort } ; fuellenOrtId: Zähler „Beim Füllen“ (für den Wareneingang)
 * @returns [{ artikelNr, artikelId, lagerOrtId, zustand, menge }] mit Vorzeichen, ohne Nullzeilen
 */
function zeilenAusBuchung(eingabe, artikel, orte, { fuellenOrtId = null } = {}) {
  const { art } = eingabe;
  if (!ARTEN_HAND[art] || art === 'inventur') throw new WawiFehler('Buchungsart unbekannt');
  const ort = (id, wofuer) => {
    const o = orte[id];
    if (!o) throw new WawiFehler(`${wofuer}: Lagerort fehlt`);
    if (!o.aktiv) throw new WawiFehler(`${wofuer}: ${o.name} ist deaktiviert`);
    if (o.art === 'zaehler') throw new WawiFehler(`${wofuer}: ${o.name} ist ein Zähler, kein Lager`);
    return o;
  };
  let von = null; let nach = null; let lager = null;
  if (art === 'umlagerung') {
    von = ort(eingabe.vonOrtId, 'Von');
    nach = ort(eingabe.nachOrtId, 'Nach');
    if (von.id === nach.id) throw new WawiFehler('Von und nach sind derselbe Lagerort');
    if (nach.art === 'lieferant') throw new WawiFehler(`Nach: ${nach.name} ist ein Lieferant, dorthin wird nicht umgelagert`);
  } else {
    lager = ort(eingabe.lagerOrtId, 'Lagerort');
    if (lager.art === 'lieferant') throw new WawiFehler(`${lager.name} ist ein Lieferant ohne eigenen Bestand; von dort wird umgelagert`);
  }
  for (const o of [von, nach, lager].filter(Boolean)) {
    if (brauchtZaehlung(o)) throw new WawiFehler(`${o.name} ist noch nicht gezählt. Zuerst die Anfangsinventur buchen.`);
  }
  if (art === 'eingang' && !fuellenOrtId) throw new WawiFehler('Zähler „Beim Füllen“ fehlt in den Lagerorten');

  const positionen = Array.isArray(eingabe.positionen) ? eingabe.positionen : [];
  if (!positionen.length) throw new WawiFehler('Keine Position angegeben');
  if (positionen.length > 200) throw new WawiFehler('Höchstens 200 Positionen je Buchung');

  const zeilen = [];
  const plus = (a, ortId, zustand, m) => { if (m) zeilen.push({ artikelNr: a.artikel_nr, artikelId: a.id, lagerOrtId: ortId, zustand, menge: runde(m) }); };
  const leerArtikel = (a) => {
    const nr = leergutArtikelNr(a);
    const l = artikel[nr];
    if (!l) throw new WawiFehler(`Pfandartikel ${nr} von ${a.artikel_nr} fehlt im Stamm`);
    return fuehrtBestand(l) ? l : null;   // Pfand ohne Bestand: Leergut wird nicht gezählt
  };

  for (const [i, p] of positionen.entries()) {
    const a = artikel[String(p.artikelNr || '').trim()];
    const wo = `Position ${i + 1}`;
    if (!a) throw new WawiFehler(`${wo}: Artikel ${p.artikelNr || '(leer)'} gibt es nicht im Stamm`);
    if (!fuehrtBestand(a)) throw new WawiFehler(`${wo}: ${a.artikel_nr} führt keinen Bestand`);
    const m1 = menge(p.menge1, `${wo}, ${a.typ === 'F' ? 'voll' : 'Menge'}`);
    // Schwund: menge2 = „davon defekt“, bei jedem Typ; sonst Leergut, nur bei Füllungen
    const m2 = art === 'schwund' ? menge(p.menge2, `${wo}, davon defekt`) : a.typ === 'F' ? menge(p.menge2, `${wo}, Leergut`) : 0;
    const m3 = art === 'umlagerung' ? menge(p.menge3, `${wo}, defekt`) : 0;
    if ((art === 'tausch' || art === 'anlieferant' || m3) && !kannDefekt(a)) throw new WawiFehler(`${wo}: ${a.artikel_nr} ist keine Füllung, Defekte gibt es nur an Füllungen`);
    if (m3 && von.art === 'lieferant') throw new WawiFehler(`${wo}: Von ${von.name} kommen keine Defekten`);
    if (!m1 && !m2 && !m3) throw new WawiFehler(`${wo}: keine Menge`);
    if (art === 'schwund' && !m1) throw new WawiFehler(`${wo}: Menge fehlt`);
    if (art === 'schwund' && m2 > m1) throw new WawiFehler(`${wo}: „davon defekt“ ist größer als die Menge`);
    // Füllung: voll an ihr selbst, Leergut am Pfandartikel. Pfandartikel: nur leer. Sonst Stück.
    const z1 = a.typ === 'F' ? 'voll' : a.typ === 'P' ? 'leer' : 'stueck';
    const l = a.typ === 'F' && m2 && art !== 'schwund' && art !== 'tausch' ? leerArtikel(a) : null;

    if (art === 'eingang') {
      // voll plus am Lager; mitgegebenes Leergut minus am Lager und plus „beim Füllen“
      plus(a, lager.id, z1, m1);
      if (l) { plus(l, lager.id, 'leer', -m2); plus(l, fuellenOrtId, 'leer', m2); }
    } else if (art === 'abgang' || art === 'eigenverbrauch') {
      // Eigenverbrauch wie ein Abgang: voll entnommen minus, zurückgestelltes Leergut plus
      plus(a, lager.id, z1, -m1);
      if (l) plus(l, lager.id, 'leer', m2);
    } else if (art === 'schwund') {
      // zwei Zeilen, damit im Journal Schwund und Defekt getrennt stehen
      plus(a, lager.id, z1, -(m1 - m2));
      if (m2) { plus(a, lager.id, z1, -m2); zeilen[zeilen.length - 1].defekt = true; }
    } else if (art === 'umlagerung') {
      // Ware geht von → nach, Leergut kommt nach → von zurück
      plus(a, von.id, z1, -m1); plus(a, nach.id, z1, m1);
      if (l) { plus(l, nach.id, 'leer', -m2); plus(l, von.id, 'leer', m2); }
      plus(a, von.id, 'defekt', -m3); plus(a, nach.id, 'defekt', m3);
    } else if (art === 'tausch') {
      for (const [zustand, m] of tauschMengen(m1, m2)) plus(a, lager.id, zustand, m);
    } else if (art === 'anlieferant') {
      plus(a, lager.id, 'defekt', -m1);
    }
  }
  if (!zeilen.length) throw new WawiFehler('Die Buchung ergibt keine Bewegung');
  return zeilen;
}

const schluessel = (artikelId, lagerOrtId, zustand) => `${artikelId}|${lagerOrtId}|${zustand}`;

/**
 * Inventur an einem Lagerort: gebucht wird nur die Differenz zum Soll (Summe der Buchungen).
 * gezaehlt: [{ artikelNr, voll?, leer?, stueck?, defekt? }] – nur die gezählten Artikel; was nicht in der Liste steht, bleibt.
 * Ein leeres Feld neben einem ausgefüllten ist nicht gezählt und bleibt ebenfalls (#734).
 * soll: { 'artikelId|ortId|zustand': Menge }
 * @returns { zeilen: [... wie oben, nur Differenzen ≠ 0], gezaehlt: [{ artikelNr, zustand, soll, ist, differenz }] }
 */
function inventurZeilen({ ort, gezaehlt }, artikel, soll) {
  if (!ort) throw new WawiFehler('Lagerort fehlt');
  if (!ort.aktiv) throw new WawiFehler(`${ort.name} ist deaktiviert`);
  if (!hatBestand(ort)) throw new WawiFehler(`${ort.name} hat keinen eigenen Bestand, dort wird nicht gezählt`);
  const liste = Array.isArray(gezaehlt) ? gezaehlt : [];
  if (liste.length > 1000) throw new WawiFehler('Höchstens 1000 Positionen je Inventur');
  const gesehen = new Set();
  const zeilen = [];
  const uebersicht = [];
  for (const [i, p] of liste.entries()) {
    const a = artikel[String(p.artikelNr || '').trim()];
    const wo = `Position ${i + 1}`;
    if (!a) throw new WawiFehler(`${wo}: Artikel ${p.artikelNr || '(leer)'} gibt es nicht im Stamm`);
    if (!fuehrtBestand(a)) throw new WawiFehler(`${wo}: ${a.artikel_nr} führt keinen Bestand`);
    const angegeben = (z) => p[z] !== undefined && p[z] !== null && p[z] !== '';
    // Defekte nach einem Typwechsel des Artikels lassen sich noch auf 0 zählen
    const defektErlaubt = kannDefekt(a) || !!Number(soll[schluessel(a.id, ort.id, 'defekt')]);
    const zustaende = [...zustaendeVon(a), ...(defektErlaubt ? ['defekt'] : [])].filter(angegeben);
    if (!zustaende.length) throw new WawiFehler(`${wo}: für ${a.artikel_nr} ist keine passende Menge eingetragen`);
    for (const zustand of zustaende) {
      const k = schluessel(a.id, ort.id, zustand);
      if (gesehen.has(k)) throw new WawiFehler(`${a.artikel_nr} steht doppelt in der Inventur`);
      gesehen.add(k);
      const ist = menge(p[zustand], `${wo}, ${zustand === 'stueck' ? 'Stück' : zustand}`);
      const s = runde(Number(soll[k]) || 0);
      const differenz = runde(ist - s);
      uebersicht.push({ artikelNr: a.artikel_nr, zustand, soll: s, ist, differenz });
      if (differenz) zeilen.push({ artikelNr: a.artikel_nr, artikelId: a.id, lagerOrtId: ort.id, zustand, menge: differenz });
    }
  }
  return { zeilen, gezaehlt: uebersicht };
}

/** Bestand je Ort, Artikel, Zustand aus Summenzeilen [{ artikel_id, lager_ort_id, zustand, menge }] → Karte für inventurZeilen. */
const sollKarte = (summen) => Object.fromEntries(summen.map((r) => [schluessel(r.artikel_id, r.lager_ort_id, r.zustand), Number(r.menge) || 0]));

/** „Bestand danach“: Summen vorher plus Zeilen der Buchung, je Artikel, Ort, Zustand. */
function bestandDanach(zeilen, soll) {
  const k = new Map();
  for (const z of zeilen) {
    const key = schluessel(z.artikelId, z.lagerOrtId, z.zustand);
    const alt = k.get(key) || { ...z, vorher: runde(Number(soll[key]) || 0), menge: 0 };
    alt.menge = runde(alt.menge + z.menge);
    k.set(key, alt);
  }
  return [...k.values()].map((z) => ({ artikelNr: z.artikelNr, lagerOrtId: z.lagerOrtId, zustand: z.zustand, vorher: z.vorher, aenderung: z.menge, nachher: runde(z.vorher + z.menge) }));
}

// Schalter (HANDOFF-682, 6.1). Standard aus; WAWI_AUS=1 schlägt alle.
const SCHALTER = {
  aktiv: { standard: '0', art: 'janein' },
  nur_fuer: { standard: '', art: 'personen' }, // PR 8d: Testphase – sichtbar nur für diese Benutzernamen/E-Mails; leer = für alle
  buchen_auto: { standard: '0', art: 'janein' },
  buchen_ab: { standard: '', art: 'zeit' },
  reservieren_auto: { standard: '0', art: 'janein' },
  warnen: { standard: '0', art: 'janein' },
  standard_lager_id: { standard: '', art: 'id' },
  vorlauf_tage: { standard: '7', art: 'zahl' },
  nicht_gas_artikel: { standard: '0', art: 'janein' },
  bestand_typen: { standard: 'F,P,S,Z', art: 'typen' }, // Bestand führen je Typ (Regel für Artikel ohne eigene Angabe)
  flaschenkonto: { standard: '0', art: 'janein' }, // #685: Flaschenkonto je Kunde zeigen; aus = ausgeblendet, gebucht wird trotzdem
};
// Auf der Seite änderbar; die übrigen kommen mit dem PR, der sie benutzt (buchen_auto, buchen_ab seit PR 2)
const SCHALTER_AENDERBAR = new Set(['aktiv', 'standard_lager_id', 'buchen_auto', 'buchen_ab', 'reservieren_auto', 'warnen', 'nur_fuer', 'flaschenkonto', 'bestand_typen']);

/** Zeitpunkt für „buchen_ab“ aus der Eingabe: leer, oder JJJJ-MM-TT HH:MM (auch mit T dazwischen). */
function pruefeBuchenAb(wert) {
  const t = String(wert ?? '').trim();
  if (!t) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/.exec(t);
  if (!m) return null;
  const [, j, mo, d, h, mi] = m.map(Number);
  const dt = new Date(j, mo - 1, d, h, mi);
  if (dt.getMonth() !== mo - 1 || dt.getDate() !== d || h > 23 || mi > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;
}


function pruefeSchalter(schluessel, wert) {
  const def = SCHALTER[schluessel];
  if (!def || !SCHALTER_AENDERBAR.has(schluessel)) throw new WawiFehler(`${schluessel}: nicht änderbar`);
  const t = wert == null ? '' : String(wert).trim();
  if (def.art === 'janein') {
    if (t !== '0' && t !== '1') throw new WawiFehler(`${schluessel}: 0 oder 1 erwartet`);
    return t;
  }
  if (def.art === 'zeit') {
    const z = pruefeBuchenAb(t);
    if (z === null) throw new WawiFehler(`${schluessel}: Zeitpunkt als JJJJ-MM-TT HH:MM`);
    return z;
  }
  if (def.art === 'personen') {
    const namen = personenListe(t);
    if (namen.length > 20) throw new WawiFehler(`${schluessel}: höchstens 20 Personen`);
    if (namen.some((n) => n.length > 120 || !/^[\p{L}\p{N}._@+-]+$/u.test(n))) throw new WawiFehler(`${schluessel}: Benutzernamen oder E-Mails, mit Komma getrennt`);
    return namen.join(', ');
  }
  if (def.art === 'typen') {
    const teile = t.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (teile.some((x) => !BESTAND_TYPEN.includes(x))) throw new WawiFehler(`${schluessel}: Typen aus ${BESTAND_TYPEN.join(', ')}, mit Komma getrennt`);
    return BESTAND_TYPEN.filter((x) => teile.includes(x)).join(',');
  }
  if (def.art === 'id') {
    if (t === '') return '';
    if (!/^\d+$/.test(t)) throw new WawiFehler(`${schluessel}: Lagerort-ID erwartet`);
    return t;
  }
  throw new WawiFehler(`${schluessel}: nicht änderbar`);
}

/** Liste aus „nur_fuer“: Komma, Strichpunkt oder Leerzeichen trennen, klein geschrieben, ohne Doppelte. */
function personenListe(t) {
  return [...new Set(String(t || '').split(/[\s,;]+/).map((n) => n.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Sieht diese Person die Warenwirtschaft? (PR 8d) Nur Anzeige und Bedienung; die Läufe (Abgleich, Reservierung, Warnung)
 * richten sich weiter allein nach „aktiv“. Leeres „nur_fuer“ = alle. Treffer über Benutzername oder E-Mail.
 */
function sichtbarFuer(s, user) {
  if (!s?.aktiv) return false;
  const liste = personenListe(s.werte?.nur_fuer);
  if (!liste.length) return true;
  const ich = [user?.username, user?.email].filter(Boolean).map((x) => String(x).toLowerCase());
  return ich.some((x) => liste.includes(x));
}

/** Wirksame Schalter aus den gespeicherten Zeilen; mit aus=true (WAWI_AUS=1) ist alles 0. */
function wirksameSchalter(zeilen, { aus = false } = {}) {
  const gespeichert = Object.fromEntries((zeilen || []).map((z) => [z.schluessel, z.wert == null ? '' : String(z.wert)]));
  const werte = Object.fromEntries(Object.entries(SCHALTER).map(([k, d]) => [k, k in gespeichert ? gespeichert[k] : d.standard]));
  if (aus) for (const [k, d] of Object.entries(SCHALTER)) if (d.art === 'janein') werte[k] = '0';
  return { werte, aus, aktiv: werte.aktiv === '1' };
}

/** Lagerort aus der Eingabe prüfen (anlegen und ändern). */
function pruefeOrt(e, { neu = true } = {}) {
  const w = {};
  if (neu || 'name' in e) {
    const name = String(e.name ?? '').trim();
    if (!name) throw new WawiFehler('Name fehlt');
    if (name.length > 80) throw new WawiFehler('Name: höchstens 80 Zeichen');
    w.name = name;
  }
  if (neu || 'art' in e) {
    if (!ORT_ARTEN.includes(e.art) || e.art === 'zaehler') throw new WawiFehler('Art: Lager, Außenlager, Fahrzeug oder Lieferant');
    w.art = e.art;
  }
  if ('fahrzeug' in e) {
    const f = String(e.fahrzeug ?? '').trim();
    if (f.length > 40) throw new WawiFehler('Fahrzeug: höchstens 40 Zeichen');
    w.fahrzeug = f || null;
  }
  for (const feld of ['ladebasis_id', 'geraet_id']) {
    if (feld in e) {
      const v = e[feld];
      if (v === null || v === '' || v === undefined) w[feld] = null;
      else if (/^\d+$/.test(String(v))) w[feld] = Number(v);
      else throw new WawiFehler(`${feld}: Zahl erwartet`);
    }
  }
  if ('aktiv' in e) w.aktiv = e.aktiv ? 1 : 0;
  if ('inventur_tage' in e) {
    // Rhythmus der Inventur (PR 7): leer = ohne, sonst 1 bis 366 Tage
    const v = e.inventur_tage;
    if (v === null || v === '' || v === undefined) w.inventur_tage = null;
    else if (/^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= 366) w.inventur_tage = Number(v);
    else throw new WawiFehler('Inventur alle … Tage: ganze Zahl von 1 bis 366 oder leer');
  }
  if ('sortierung' in e) {
    const s = Number(e.sortierung);
    if (!Number.isInteger(s)) throw new WawiFehler('Sortierung: ganze Zahl');
    w.sortierung = s;
  }
  return w;
}

/** Schlüssel eines neuen Lagerorts aus dem Namen (eindeutig machen macht der Aufrufer). */
const ortSchluessel = (name) => String(name).toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'ort';

/** Eine Zeile des Journals als CSV (Semikolon, für Excel). */
const CSV_KOPF = ['Wann', 'Wirksam', 'Art', 'Artikel', 'Bezeichnung', 'Zustand', 'Menge', 'Lagerort', 'Quelle', 'Beleg', 'Kunde', 'Grund', 'Wer'];
const csvFeld = (v) => {
  const t = v == null ? '' : String(v);
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/**
 * Einstand einer Zeile in Cent (Betrag, positiv) aus der Preisgruppe des Artikels (gas_ek_preis):
 * Basis kg: Preis je kg × kg_fuellung × Menge; Basis Füllung: Preis × Menge. Ohne Gruppe oder Preis: null.
 * preise: [{ ek_gruppe, gueltig_ab: 'YYYY-MM-DD', preis_netto, preisbasis }]; tag: 'YYYY-MM-DD'.
 * Ein eigener Einkaufspreis je Artikel (artikel_ek_preis) kommt mit PR 8.
 */
function einstandCent(a, mengeBetrag, preise, tag) {
  if (!a || !a.ek_gruppe || !mengeBetrag) return null;
  let best = null;
  for (const p of preise || []) {
    if (p.ek_gruppe !== a.ek_gruppe || p.gueltig_ab > tag) continue;
    if (!best || p.gueltig_ab > best.gueltig_ab) best = p;
  }
  if (!best) return null;
  const preis = Number(best.preis_netto);
  if (!Number.isFinite(preis) || preis <= 0) return null;
  let euro;
  if (best.preisbasis === 'kg') {
    const kg = Number(a.kg_fuellung);
    if (!Number.isFinite(kg) || kg <= 0) return null;
    euro = preis * kg * Math.abs(mengeBetrag);
  } else euro = preis * Math.abs(mengeBetrag);
  return Math.round(euro * 100);
}

function journalAlsCsv(zeilen, { einstand = false } = {}) {
  const zwei = (n) => String(n).padStart(2, '0');
  // Ortszeit des Servers, wie die Datenbank sie liefert
  const datum = (d) => {
    if (!d) return '';
    const t = new Date(d);
    return `${t.getFullYear()}-${zwei(t.getMonth() + 1)}-${zwei(t.getDate())} ${zwei(t.getHours())}:${zwei(t.getMinutes())}`;
  };
  const reihen = zeilen.map((z) => [datum(z.gebucht_am), datum(z.wirksam_am), z.art, z.artikel_nr, z.bezeichnung, z.zustand,
    String(Number(z.menge)).replace('.', ','), z.lager_ort_name, z.quelle, z.quelle_ref, z.kunde_nr, z.grund, z.von_name,
    BEREICHE[z.bereich] || z.bereich || '', z.zweck || '',
    ...(einstand ? [z.einstand_cent == null ? '' : (z.einstand_cent / 100).toFixed(2).replace('.', ',')] : [])]);
  const kopf = [...CSV_KOPF, 'Bereich', 'Zweck', ...(einstand ? ['Einstand netto €'] : [])];
  return [kopf, ...reihen].map((r) => r.map(csvFeld).join(';')).join('\r\n') + '\r\n';
}

module.exports = {
  fuehrtBestand, leergutArtikelNr, zustaendeVon, kannDefekt, tauschMengen, hatBestand, brauchtZaehlung,
  zeilenAusBuchung, inventurZeilen, sollKarte, bestandDanach, menge,
  SCHALTER, SCHALTER_AENDERBAR, pruefeSchalter, personenListe, sichtbarFuer, pruefeBuchenAb, wirksameSchalter, pruefeOrt, ortSchluessel,
  journalAlsCsv, ARTEN_HAND, BEREICHE, einstandCent, ORT_ARTEN, WawiFehler, TYPEN_MIT_BESTAND, BESTAND_TYPEN, setzeTypenMitBestand,
};
