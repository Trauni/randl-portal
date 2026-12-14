/**
 * Warenwirtschaft (#682, PR 1). Eingehängt unter /api/wawi mit requireArea('artikel.lesen').
 *
 *   GET   /status                    { aktiv, aus, rechte }       immer, auch ausgeschaltet (für das Menü)
 *   GET   /orte                      Lagerorte mit Zählstand
 *   GET   /artikel                   Artikel, die Bestand führen (Auswahl beim Buchen)
 *   GET   /bestand?ort=ID            Bestand je Artikel an einem Ort, mit reserviert und verfügbar (PR 4)
 *   POST  /buchungen/vorschau        was eine Buchung bewirkt, ohne zu schreiben
 *   POST  /buchungen                 buchen (lager.buchen; Inventur: lager.inventur; Eigenverbrauch: lager.entnahme)
 *   GET   /journal                   Filter: von, bis, artikel, ort, quelle (hand|auto), art, limit, offset
 *   GET   /journal.csv               dasselbe als CSV (Filter auch bereich; Einstand nur mit artikel.einkauf)
 *   GET   /inventur/vorlage?ort=ID   Zählvorlage: Artikel mit Bestand oder Schwelle, Soll, Mindest, reserviert (lager.inventur, PR 7)
 *   GET   /inventuren?ort=ID         gebuchte Inventuren mit Summe nachliefern; /inventuren/:id Zeilen; /inventuren/:id.md Liste zum Bestellen
 *   GET   /widmann                   Widmann-Liste mit vorgeschlagenem Stamm-Artikel             (lager.einstellungen, PR 7)
 *   POST  /widmann/uebernehmen       { zuordnung: [{ itemId, artikelNr }] } → Mindestbestände am Ort Widmann (lager.einstellungen)
 *   GET   /bilder                    Vorschaubild je Artikel (Ansicht „Bilder“, PR 8)
 *   GET   /artikel/:nr/bilder        Bilder eines Artikels; POST hochladen (artikel.bearbeiten, Feld „bilder“)
 *   PUT   /bilder/:id/vorschaubild   DELETE /bilder/:id (weich)                   (artikel.bearbeiten)
 *   GET   /bilder/:id, /bilder/:id/vorschau  Datei bzw. Vorschau 640 px
 *   GET   /artikel/:nr/ek-preise     eigener Einkaufspreis; POST neuer Stand       (artikel.einkauf)
 *   GET   /artikel/:nr/bestand       Bestand je Lagerort, Reserviert für, Schwellen
 *   GET   /flaschenkonto?kunde=      Pfandflaschen beim Kunden; POST /flaschenkonto/anfang (lager.buchen)
 *   GET   /entnahme?bereich=         Bereiche und „oft entnommen“ für den Eigenverbrauch (lager.entnahme, PR 6)
 *   GET   /einstellungen             Schalter und Lagerorte                  (lager.einstellungen)
 *   PUT   /einstellungen/:schluessel { wert }                                (lager.einstellungen)
 *   POST  /orte, PATCH /orte/:id     Lagerorte anlegen und ändern            (lager.einstellungen)
 *   DELETE /orte/:id?nach=ID|verwerfen  Lagerort ohne Buchungen löschen, Mindestbestände ziehen um (lager.einstellungen)
 *   GET   /lieferanten               Lieferanten aus Lexware mit Zahl der Artikel
 *   POST  /lieferanten/abgleich      Lieferanten aus Lexware holen (nur lesen) (lager.einstellungen)
 *   GET   /bestellvorschlag?lieferant=ID  fehlende Mengen über alle eigenen Lager (lager.buchen)
 *   GET   /abgleich                  Stand des Abgleichlaufs, nicht gebuchte Belege und Touren (lager.einstellungen)
 *   POST  /abgleich/jetzt            einen Lauf sofort starten               (lager.einstellungen)
 *   GET   /reservierungen            offene Reservierungen mit Deckung, Zähler
 *   POST  /reservierungen            von Hand reservieren                    (lager.buchen)
 *   POST  /reservierungen/:id/aufheben  Reservierung von Hand aufheben       (lager.buchen)
 *   POST  /reservierungen/jetzt      Reservierungen aktualisieren (Shop höchstens alle 5 Minuten) (lager.buchen)
 *   GET   /uebersicht                Kennzahlen, Zu erledigen, Fahrzeuge, letzte Buchungen (PR 5)
 *   GET   /pflege?liste=leergewicht|lagerort   Pflegeliste
 *   GET   /schwellen?ort=ID          Gruppenvorgaben und Einzelwerte eines Orts (lager.einstellungen)
 *   PUT   /schwellen                 { artikel_id | gruppe_id, lager_ort_id, mindest, melde } (lager.einstellungen)
 *
 * Ist der Schalter „aktiv“ aus (oder WAWI_AUS=1), antworten alle Seiten außer Status und Einstellungen mit 409.
 */
const express = require('express');
const { WawiFehler, journalAlsCsv, SCHALTER, SCHALTER_AENDERBAR, ARTEN_HAND, BEREICHE } = require('../../../utils/wawiRegeln');
const R = require('../../../utils/wawiRegeln');
const { inventurMarkdown } = require('../../../utils/wawiInventurRegeln');

const benutzer = (req) => {
  const u = req.session?.user || {};
  return { id: u.id || null, username: u.username || null, fullName: u.fullName || u.display_name || u.name || u.username || null };
};

const sicher = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof WawiFehler) return res.status(400).json({ error: err.message });
    // Bildablage (PR 8): Fehler mit eigenem Status (leer, zu groß, nicht gefunden, Ablage fehlt)
    if ([400, 404, 409, 503].includes(err.status) && err.message) return res.headersSent ? res.end() : res.status(err.status).json({ error: err.message });
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Ein Bild ist größer als 15 MB' });
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Zu viele Bilder auf einmal' });
    console.error('[WaWi]', req.method, req.originalUrl, err);
    res.status(500).json({ error: 'Warenwirtschaft: interner Fehler' });
  }
};

/**
 * store: Schnittstelle wie services/wawiLager.js
 * abgleich: Schnittstelle wie services/wawiAbgleich.js (status, offene, einLauf)
 * reservierung: Schnittstelle wie services/wawiReservierung.js (liste, reserviertAmOrt, legeAn, hebeAuf, einLauf, status)
 * warnung: Schnittstelle wie services/wawiWarnung.js (pruefeBald, fuerOrt, warnungenJeOrt, uebersicht, pflege, schwellen, setzeSchwelle)
 * darf(req, recht): Recht der angemeldeten Person
 */
function erstelleWawiRouter({ store, abgleich, reservierung, warnung, widmann, artikel, bild, einkauf, darf }) {
  const router = express.Router();

  const recht = (r) => (req, res, next) => (darf(req, r) ? next() : res.status(403).json({ error: 'Keine Berechtigung' }));
  const aktiv = async (req, res, next) => {
    let s;
    try { s = await store.schalter(); } catch (err) {
      console.error('[WaWi] Schalter:', err.message);
      return res.status(500).json({ error: 'Warenwirtschaft: Schalter nicht lesbar' });
    }
    if (!s.aktiv) return res.status(409).json({ error: s.aus ? 'Warenwirtschaft ist abgeschaltet (WAWI_AUS)' : 'Warenwirtschaft ist ausgeschaltet' });
    // PR 8d: Testphase – nur die Personen aus „nur_fuer“ (die Einstellungen bleiben für die Geschäftsführung erreichbar)
    if (!R.sichtbarFuer(s, req.session?.user)) return res.status(409).json({ error: 'Warenwirtschaft ist für dich noch nicht freigeschaltet' });
    return next();
  };

  router.get('/status', sicher(async (req, res) => {
    const s = await store.schalter();
    const sichtbar = R.sichtbarFuer(s, req.session?.user);
    res.json({
      aktiv: sichtbar, aus: s.aus,
      // PR 8d: global an, aber nur für ausgewählte Personen sichtbar (Hinweis in den Einstellungen)
      testphase: s.aktiv && R.personenListe(s.werte.nur_fuer).length > 0,
      ich: req.session?.user?.username || null,
      rechte: { buchen: darf(req, 'lager.buchen'), inventur: darf(req, 'lager.inventur'), einstellungen: darf(req, 'lager.einstellungen'), artikelBearbeiten: darf(req, 'artikel.bearbeiten'), entnahme: darf(req, 'lager.entnahme'), einkauf: darf(req, 'artikel.einkauf') },
      standardLagerId: s.werte.standard_lager_id ? Number(s.werte.standard_lager_id) : null,
      // PR 7: alte Widmann-Seite und -Kachel leiten auf die Inventur am Ort Widmann um, wenn der Schalter an ist
      widmann: sichtbar && s.werte.widmann_neu === '1' ? { neu: true, ortId: (await store.orte()).find((o) => o.schluessel === 'widmann')?.id ?? null } : { neu: false, ortId: null },
      // #685: Flaschenkonto in der Kundenansicht nur mit eigenem Schalter
      flaschenkonto: sichtbar && s.werte.flaschenkonto === '1',
    });
  }));

  router.get('/orte', aktiv, sicher(async (req, res) => {
    const [orte, uebersicht, warnungen] = await Promise.all([store.orte(), store.ortUebersicht(), warnung.warnungenJeOrt()]);
    res.json({ orte: orte.map((o) => ({ ...o, aktiv: !!o.aktiv, ...(uebersicht[o.id] || { artikel: 0, negativ: 0 }), warnungen: warnungen[o.id] || 0 })) });
  }));

  router.get('/artikel', aktiv, sicher(async (req, res) => res.json({ artikel: await store.artikelMitBestand() })));

  router.get('/bestand', aktiv, sicher(async (req, res) => {
    const id = Number(req.query.ort);
    if (!Number.isInteger(id)) throw new WawiFehler('Lagerort fehlt');
    const ort = await store.ortNachId(id);
    if (!ort) return res.status(404).json({ error: 'Lagerort nicht gefunden' });
    const [zeilen, reserviert, schwellen] = await Promise.all([store.bestand(id), reservierung.reserviertAmOrt(id), warnung.fuerOrt(id)]);
    res.json({
      ort: { ...ort, aktiv: !!ort.aktiv },
      zeilen: zeilen.map((z) => {
        const r = reserviert.get(Number(z.artikel_id)) || 0;
        const basis = z.typ === 'F' ? z.voll : z.typ === 'P' ? z.leer : z.stueck;
        const s = schwellen.get(Number(z.artikel_id));
        return { ...z, reserviert: r, verfuegbar: Math.round((basis - r) * 100) / 100, mindest: s?.mindest ?? null, melde: s?.melde ?? null, stufe: s?.stufe ?? null };
      }),
    });
  }));

  // Eigenverbrauch: lager.entnahme (alle Mitarbeiter), Inventur: lager.inventur, sonst lager.buchen
  const rechtFuerArt = (art) => ARTEN_HAND[art]?.recht || 'lager.buchen';

  // Inventur: Mindestbestand am Ort zum Zeitpunkt der Zählung mitschreiben (PR 7)
  const optionen = async (e) => (e?.art === 'inventur' && /^\d+$/.test(String(e.lagerOrtId ?? '')) ? { mindest: await warnung.fuerOrt(Number(e.lagerOrtId)) } : {});

  router.post('/buchungen/vorschau', aktiv, sicher(async (req, res) => {
    if (!darf(req, rechtFuerArt(req.body?.art))) return res.status(403).json({ error: 'Keine Berechtigung' });
    res.json(await store.buche(req.body || {}, benutzer(req), { vorschau: true, ...(await optionen(req.body)) }));
  }));

  router.post('/buchungen', aktiv, sicher(async (req, res) => {
    if (!darf(req, rechtFuerArt(req.body?.art))) return res.status(403).json({ error: 'Keine Berechtigung' });
    const r = await store.buche(req.body || {}, benutzer(req), await optionen(req.body));
    warnung.pruefeBald();
    res.status(201).json(r);
  }));

  const filter = (q) => ({ von: q.von, bis: q.bis, artikel: q.artikel, ortId: q.ort, quelle: q.quelle, art: q.art, bereich: q.bereich, limit: q.limit, offset: q.offset });
  // Einstand ist ein Einkaufswert: nur mit artikel.einkauf (CLAUDE.md: Einkaufspreise sind intern)
  const ohneEinstand = (req, zeilen) => (darf(req, 'artikel.einkauf') ? zeilen : zeilen.map(({ einstand_cent, ...z }) => z));

  router.get('/journal', aktiv, sicher(async (req, res) => {
    const r = await store.journal(filter(req.query));
    res.json({ ...r, zeilen: ohneEinstand(req, r.zeilen) });
  }));

  router.get('/journal.csv', aktiv, sicher(async (req, res) => {
    const { zeilen } = await store.journal({ ...filter(req.query), limit: 20000, offset: 0 }, { maxLimit: 20000 });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lagerjournal-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + journalAlsCsv(ohneEinstand(req, zeilen), { einstand: darf(req, 'artikel.einkauf') }));
  }));

  // ---------- Inventur (PR 7) ----------

  // Zählvorlage eines Orts: Artikel mit Bestand oder Schwelle dort, mit Soll, Mindest und „reserviert“ der letzten Zählung
  router.get('/inventur/vorlage', aktiv, recht('lager.inventur'), sicher(async (req, res) => {
    const id = Number(req.query.ort);
    if (!Number.isInteger(id)) throw new WawiFehler('Lagerort fehlt');
    const ort = await store.ortNachId(id);
    if (!ort) return res.status(404).json({ error: 'Lagerort nicht gefunden' });
    const [bestand, schwellen, stamm, reserviert] = await Promise.all([store.bestand(id), warnung.fuerOrt(id), store.artikelMitBestand(), store.zaehlReservierungen(id)]);
    const nachId = new Map(stamm.map((a) => [Number(a.id), a]));
    const ids = new Set([...bestand.map((b) => Number(b.artikel_id)), ...[...schwellen.entries()].filter(([, s]) => s.mindest != null || s.melde != null).map(([k]) => k)]);
    const soll = new Map(bestand.map((b) => [Number(b.artikel_id), b]));
    const zeilen = [...ids].map((aid) => {
      const a = nachId.get(aid);
      if (!a) return null; // nicht mehr im Stamm oder ohne Bestandsführung: nicht zählbar
      const b = soll.get(aid);
      return {
        artikel_id: aid, artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, gasart: a.gasart, zustaende: a.zustaende,
        soll: { voll: b?.voll || 0, leer: b?.leer || 0, stueck: b?.stueck || 0 },
        mindest: schwellen.get(aid)?.mindest ?? null, reserviert: reserviert.get(aid) ?? null,
      };
    }).filter(Boolean).sort((x, y) => (y.mindest != null) - (x.mindest != null) || x.artikel_nr.localeCompare(y.artikel_nr));
    res.json({ ort: { ...ort, aktiv: !!ort.aktiv }, zeilen });
  }));

  router.get('/inventuren', aktiv, sicher(async (req, res) => res.json({ inventuren: await store.inventuren({ ortId: req.query.ort, limit: req.query.limit }) })));

  router.get('/inventuren/:id.md', aktiv, sicher(async (req, res) => {
    const d = await store.inventurMitZeilen(req.params.id);
    if (!d) return res.status(404).send('Nicht gefunden');
    const tag = new Date(d.kopf.wirksam_am).toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="inventur-${String(d.kopf.ort_name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${tag}.md"`);
    res.send(inventurMarkdown(d.kopf, d.zeilen));
  }));

  router.get('/inventuren/:id', aktiv, sicher(async (req, res) => {
    const d = await store.inventurMitZeilen(req.params.id);
    if (!d) return res.status(404).json({ error: 'Inventur nicht gefunden' });
    res.json(d);
  }));

  // Widmann-Liste als Schwellen am Ort Widmann übernehmen (PR 7)
  router.get('/widmann', recht('lager.einstellungen'), sicher(async (req, res) => res.json(await widmann.vorschlag())));
  router.post('/widmann/uebernehmen', recht('lager.einstellungen'), sicher(async (req, res) => {
    res.json(await widmann.uebernehmen(req.body?.zuordnung, benutzer(req)));
  }));

  // ---------- Artikel und Kunde (PR 8) ----------

  // Bilder: lesen mit artikel.lesen, ändern mit artikel.bearbeiten. Unabhängig vom Schalter „aktiv“ (gehören zum Artikelstamm).
  router.get('/bilder', sicher(async (req, res) => res.json({ bilder: await bild.vorschaubilder() })));
  router.get('/artikel/:nr/bilder', sicher(async (req, res) => res.json({ bilder: await bild.liste(req.params.nr) })));
  router.post('/artikel/:nr/bilder', recht('artikel.bearbeiten'), (req, res) => {
    const multer = require('multer');
    const fs = require('fs');
    const path = require('path');
    const crypto = require('crypto');
    let upload;
    try {
      const tmp = path.join(bild.basisOrdner(), '.tmp');
      fs.mkdirSync(tmp, { recursive: true });
      upload = multer({
        storage: multer.diskStorage({ destination: tmp, filename: (_r, _f, cb) => cb(null, crypto.randomBytes(12).toString('hex')) }),
        limits: { fileSize: bild.MAX_BYTES, files: bild.MAX_DATEIEN },
      }).array('bilder', bild.MAX_DATEIEN);
    } catch (err) { return sicher(async () => { throw err; })(req, res); }
    upload(req, res, (err) => sicher(async () => {
      if (err) {
        await Promise.all((req.files || []).map((f) => fs.promises.rm(f.path, { force: true }).catch(() => {})));
        throw err;
      }
      // multer liefert den Originalnamen als latin1 – für Umlaute nach UTF-8 umdeuten
      const files = (req.files || []).map((f) => ({ ...f, originalname: Buffer.from(f.originalname, 'latin1').toString('utf8') }));
      res.json(await bild.speichere(req.params.nr, files, benutzer(req)));
    })(req, res));
  });
  router.put('/bilder/:id/vorschaubild', recht('artikel.bearbeiten'), sicher(async (req, res) => res.json(await bild.setzeVorschaubild(req.params.id))));
  router.delete('/bilder/:id', recht('artikel.bearbeiten'), sicher(async (req, res) => res.json(await bild.loesche(req.params.id, benutzer(req)))));
  router.get('/bilder/:id/vorschau', sicher(async (req, res) => bild.sendeDatei(res, await bild.oeffne(req.params.id, { vorschau: true }))));
  router.get('/bilder/:id', sicher(async (req, res) => bild.sendeDatei(res, await bild.oeffne(req.params.id))));

  // Eigener Einkaufspreis: nur mit artikel.einkauf (intern)
  router.get('/artikel/:nr/ek-preise', recht('artikel.einkauf'), sicher(async (req, res) => res.json(await artikel.ekPreise(req.params.nr))));
  router.post('/artikel/:nr/ek-preise', recht('artikel.einkauf'), sicher(async (req, res) => res.status(201).json(await artikel.legeEkPreisAn(req.params.nr, req.body, benutzer(req)))));

  // Bestand eines Artikels je Lagerort mit „Reserviert für“
  router.get('/artikel/:nr/bestand', aktiv, sicher(async (req, res) => res.json(await artikel.bestand(req.params.nr))));

  // Flaschenkonto eines Kunden (#517): ?kunde=Lexware-Nr (mehrfach möglich). Kundendaten: nur Gashandel oder wer bucht.
  const kundenRecht = (req, res, next) => (darf(req, 'gashandel') || darf(req, 'lager.buchen') ? next() : res.status(403).json({ error: 'Keine Berechtigung' }));
  // #685: eigener Schalter „flaschenkonto“ (Standard aus). Die Buchungen am Zähler „Beim Kunden“ laufen unabhängig davon weiter.
  const kontoAn = async (req, res, next) => {
    let s;
    try { s = await store.schalter(); } catch (err) {
      console.error('[WaWi] Schalter:', err.message);
      return res.status(500).json({ error: 'Warenwirtschaft: Schalter nicht lesbar' });
    }
    return s.werte.flaschenkonto === '1' ? next() : res.status(409).json({ error: 'Flaschenkonto ist ausgeschaltet' });
  };
  router.get('/flaschenkonto', aktiv, kundenRecht, kontoAn, sicher(async (req, res) => {
    const k = req.query.kunde;
    res.json(await artikel.flaschenkonto(Array.isArray(k) ? k : [k]));
  }));
  router.get('/flaschenkonto/pfandartikel', aktiv, kundenRecht, kontoAn, sicher(async (req, res) => res.json({ artikel: await artikel.pfandartikel() })));
  router.post('/flaschenkonto/anfang', aktiv, recht('lager.buchen'), kontoAn, sicher(async (req, res) => res.status(201).json(await artikel.setzeAnfang(req.body, benutzer(req)))));

  // Eigenverbrauch am Handy (PR 6): Bereiche und „oft entnommen von <Bereich>“
  router.get('/entnahme', aktiv, recht('lager.entnahme'), sicher(async (req, res) => {
    const bereich = String(req.query.bereich || '');
    res.json({ bereiche: BEREICHE, oft: BEREICHE[bereich] ? await store.oftEntnommen(bereich) : [] });
  }));

  router.get('/einstellungen', recht('lager.einstellungen'), sicher(async (req, res) => {
    const [s, gespeichert, orte, geraete, fahrzeuge] = await Promise.all([store.schalter(), store.schalterGespeichert(), store.orte(), store.geraete(), store.fahrzeugTexte()]);
    const info = Object.fromEntries(gespeichert.map((g) => [g.schluessel, g]));
    res.json({
      aus: s.aus,
      schalter: Object.keys(SCHALTER).map((k) => ({ schluessel: k, wert: s.werte[k], aenderbar: SCHALTER_AENDERBAR.has(k), geaendert_von: info[k]?.geaendert_von || null, geaendert_am: info[k]?.geaendert_am || null })),
      orte: orte.map((o) => ({ ...o, aktiv: !!o.aktiv })),
      geraete,
      fahrzeuge,
    });
  }));

  router.get('/abgleich', recht('lager.einstellungen'), sicher(async (req, res) => {
    res.json({ ...abgleich.status(), ...(await abgleich.offene()) });
  }));

  router.post('/abgleich/jetzt', recht('lager.einstellungen'), sicher(async (req, res) => {
    res.json(await abgleich.einLauf());
  }));

  router.get('/reservierungen', aktiv, sicher(async (req, res) => {
    const ort = /^\d+$/.test(String(req.query.ort || '')) ? Number(req.query.ort) : null;
    const [l, s] = [await reservierung.liste({ ortId: ort }), await store.schalter()];
    res.json({ ...l, lauf: reservierung.status(), automatisch: s.werte.reservieren_auto === '1' });
  }));

  router.post('/reservierungen/jetzt', aktiv, recht('lager.buchen'), sicher(async (req, res) => {
    res.json(await reservierung.einLauf());
  }));

  router.post('/reservierungen', aktiv, recht('lager.buchen'), sicher(async (req, res) => {
    const r = await reservierung.legeAn(req.body || {}, benutzer(req));
    warnung.pruefeBald();
    res.status(201).json(r);
  }));

  router.post('/reservierungen/:id/aufheben', aktiv, recht('lager.buchen'), sicher(async (req, res) => {
    const r = await reservierung.hebeAuf(req.params.id, benutzer(req));
    warnung.pruefeBald();
    res.json(r);
  }));

  router.get('/uebersicht', aktiv, sicher(async (req, res) => {
    res.json(await warnung.uebersicht({ reservierung, darfEinstellungen: darf(req, 'lager.einstellungen') }));
  }));

  router.get('/pflege', aktiv, sicher(async (req, res) => {
    res.json({ liste: String(req.query.liste || ''), artikel: await warnung.pflege(String(req.query.liste || '')) });
  }));

  router.get('/schwellen', aktiv, recht('lager.einstellungen'), sicher(async (req, res) => {
    if (!/^\d+$/.test(String(req.query.ort || ''))) throw new WawiFehler('Lagerort fehlt');
    res.json(await warnung.schwellen(Number(req.query.ort)));
  }));

  router.put('/schwellen', aktiv, recht('lager.einstellungen'), sicher(async (req, res) => {
    res.json(await warnung.setzeSchwelle(req.body || {}, benutzer(req)));
  }));

  router.put('/einstellungen/:schluessel', recht('lager.einstellungen'), sicher(async (req, res) => {
    // PR 8d: wer die Liste „nur für“ setzt, muss selbst drauf stehen (sonst sperrt man sich aus)
    if (req.params.schluessel === 'nur_fuer') {
      const liste = R.personenListe(req.body?.wert);
      if (liste.length && !R.sichtbarFuer({ aktiv: true, werte: { nur_fuer: liste.join(',') } }, req.session?.user)) {
        throw new WawiFehler(`Trag dich selbst mit ein (${req.session?.user?.username || 'dein Benutzername'}), sonst siehst du die Warenwirtschaft nicht mehr`);
      }
    }
    await store.setzeSchalter(req.params.schluessel, req.body?.wert, benutzer(req).fullName);
    res.json({ ok: true });
  }));

  router.post('/orte', recht('lager.einstellungen'), sicher(async (req, res) => {
    const o = await store.legeOrtAn(req.body || {});
    res.status(201).json({ ...o, aktiv: !!o.aktiv });
  }));

  router.patch('/orte/:id', recht('lager.einstellungen'), sicher(async (req, res) => {
    const o = await store.aendereOrt(Number(req.params.id), req.body || {});
    if (!o) return res.status(404).json({ error: 'Lagerort nicht gefunden' });
    res.json({ ...o, aktiv: !!o.aktiv });
  }));

  router.delete('/orte/:id', recht('lager.einstellungen'), sicher(async (req, res) => {
    res.json(await einkauf.loescheOrt(Number(req.params.id), req.query.nach || null));
  }));

  // Lieferanten (aus Lexware, nur gelesen) und Bestellvorschlag
  router.get('/lieferanten', aktiv, sicher(async (req, res) => res.json({ lieferanten: await einkauf.lieferanten() })));
  router.post('/lieferanten/abgleich', recht('lager.einstellungen'), sicher(async (req, res) => res.json(await einkauf.abgleichen())));
  router.get('/bestellvorschlag', aktiv, recht('lager.buchen'), sicher(async (req, res) => res.json(await einkauf.vorschlag(req.query.lieferant))));

  return router;
}

module.exports = { erstelleWawiRouter };
