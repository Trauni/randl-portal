# Auftrag #682: Warenwirtschaft im Portal

Übergabe an Claude Code. Stand 11.12.2026, geschrieben gegen `main` bei v1.65.0 (Commit `29d0b06`).
Abschnitt 4 geprüft mit PR 0 (11.12.2026), Abweichungen stehen in Abschnitt 4.1.

**Start:** Diese Datei ganz lesen, dann Abschnitt 4 (Ist-Stand) gegen den aktuellen Code prüfen, dann mit PR 0 beginnen. Ein PR nach dem anderen, in der Reihenfolge aus Abschnitt 8. Nach jedem PR kurz berichten und auf das Einspielen durch Klaus warten, bevor der nächste auf dem vorherigen aufbaut.

---

## 1 Ziel

Das Portal bekommt eine Warenwirtschaft für alle drei Bereiche (Zeltverleih, Maschinenbau, Gashandel): ein Artikelstamm, Bestände je Lagerort, ein Buchungsjournal, Reservierungen, Minderbestand-Warnung, Eigenverbrauch, Stücklisten und die Verfügbarkeit von Mietmaterial. Sie sitzt im Menü dort, wo heute der Abschnitt „Artikel“ steht, und heißt „Warenwirtschaft“.

Leitlinie: **Der Bestand ist immer die Summe der Buchungen.** Es gibt keine Bestandszahl, die jemand von Hand überschreibt. Gezählt wird nur zur Kontrolle (Inventur), gebucht wird die Differenz.

**Im Stamm stehen nur Artikel, die es in Lexware gibt** (Entscheidung Klaus 11.12.2026). Zelte werden als ein Artikel vermietet und führen keinen Bestand; ihre Einzelteile kennt nur Rentman. Einzelware kann Bestand führen, das wird je Artikel entschieden (Abschnitt 5.3). Zwischen den Artikeln in Lexware und dem Material in Rentman gibt es heute keine Zuordnung; die kommt mit PR 13.

**Rentman ist Quelle auf Zeit** (Entscheidung Klaus 11.12.2026). Zwei Folgen:

- **Der Bestand in Rentman ist nicht gepflegt:** Dort steht alles auf 100, damit nie etwas „aus“ ist. Diese Zahl wird nirgends gelesen, gezeigt oder gerechnet. Der Bestand von Einzelware im Verleih kommt aus dem Journal des Portals und beginnt mit einer Zählung nach dem Umzug des Firmengebäudes (geplant März 2027). Bis dahin gibt es für Mietmaterial keinen Bestand und kein „frei“, nur „belegt“.
- **Rentman soll später abgelöst werden können.** Heute fehlt dafür noch zu viel, also bleibt Rentman die Quelle für Projekte und Belegung. Aber: Jeder Rentman-Zugriff der Warenwirtschaft läuft über eine einzige Stelle (Abschnitt 6.7), und keine Tabelle der Warenwirtschaft braucht eine Rentman-ID, um zu funktionieren.

## 2 Nicht Teil dieses Auftrags

| Thema | Warum nicht |
|---|---|
| Auswertung / BI-Dashboard / Kalkulator | Entscheidung Klaus 11.12.2026: erst nach Abschluss eines Geschäftsjahres sinnvoll, Kundenpreise weichen zu oft ab |
| Rabattgruppen und Kundensonderpreise | Preise an Kunden laufen über Lexware und den Shop; erst Bestandsaufnahme der abweichenden Kundenpreise |
| Shop zeigt „lieferbar ab“ oder Bestände | Der Shop wird nicht angefasst (Abschnitt 3). Höchstens eine Vorschlagsdatei wie `docs/gas-webshop-610-vorschlag.md` |
| Rückschreiben nach Lexware (#619), neue Schreibwege nach Lexware | eigener Auftrag, braucht Rücksprache |
| Umbau auf interne Artikel-ID als Primärschlüssel (#621) | eigener Auftrag. Hier wird nur additiv gearbeitet |
| SER abbauen, Kassenrecht Lagerverkauf (#634) | eigene Aufgaben |
| Schreiben nach Rentman | Rentman wird nur gelesen |
| Rentman ablösen (Projekte, Angebote, Packlisten im Portal) | Klaus überlegt das, heute fehlt dafür zu viel. Hier wird nur so gebaut, dass es später möglich bleibt (Abschnitt 6.7) |
| Bestand aus Rentman lesen | Entscheidung Klaus 11.12.2026: in Rentman steht alles auf 100, die Zahl ist wertlos |
| Artikel anlegen, die es in Lexware nicht gibt (zum Beispiel die Einzelteile eines Zelts als eigene Artikel) | Entscheidung Klaus 11.12.2026: nur Lexware-Artikel. Die Teile eines Zelts bleiben in Rentman |

Wenn eine Aufgabe aus dieser Datei nur lösbar scheint, indem eine dieser Grenzen fällt: anhalten und fragen.

---

## 3 Schutz des Gasshops und der Fahrer-App (harte Regeln)

Der Gasshop und die Fahrer-App laufen im Tagesgeschäft. Kein PR dieses Auftrags darf sie stören. Die Regeln gelten für jeden PR ohne Ausnahme, außer Klaus gibt eine einzelne Ausnahme schriftlich frei.

### 3.1 Was im Code geprüft ist

- Der Shop ist ein **eigenes Repo** (`gas-webshop`) und ein eigener Docker-Stack. Den Katalog im Kundenshop holt der Shop **direkt aus Lexware** (Präfix `RG-`, 5 Minuten Cache), nicht aus dem Portal.
- Das Portal spricht mit dem Shop über `src/routes/api/finance/shopClient.js` (Admin-API) und an zwei Stellen direkt mit der Shop-Datenbank (`pg`, Port 5433): `src/routes/api/finance/customers.js` und `src/services/ser-customer-push.js`.
- **Lexware-Schlüssel ist geteilt:** 2 Anfragen je Sekunde für Portal und Shop zusammen. `src/services/lexware.js` schickt deshalb höchstens 1 Anfrage je Sekunde über eine Warteschlange. Wer daran vorbei Lexware abfragt, nimmt dem Shop das Kontingent weg.
- Die Fahrer-App (eigene APK auf den Tablets, auch das Lager-Tablet) liest ihre Artikel über `artikel()` in `src/services/fahrerTouren.js`: **alle Zeilen aus `gas_artikel` mit `aktiv = 1`**. Jeder aktive Artikel im Stamm erscheint also in der App.
- Die interne Route `GET /internal/artikel/shop-sichtbar` ist für den Shop gedacht (#610), der Shop nutzt sie noch nicht.
- Der Datenbank-Pool des Portals hat 10 Verbindungen (`src/db.js`), geteilt mit allem anderen.

### 3.2 Regeln

1. **Shop:** Kein Commit im Repo `gas-webshop`, keine Änderung unter `/srv/docker/gas-webshop`, kein neuer Zugriff auf die Shop-Datenbank. Kein neues `require('pg')`, kein neuer `gasPool`.
2. **Shop-API:** Neuer Code ruft `shopFetch` nur mit **GET** auf und nur auf Endpunkte, die das Portal heute schon liest. Kein POST, PUT oder DELETE aus Warenwirtschafts-Code. Bestellungen werden nie von der Warenwirtschaft geändert. Zusätzliche Last: höchstens ein GET alle 5 Minuten.
3. **Lexware:** Keine neuen Schreibaufrufe (`createArticle`, Artikel-PUT, Preise, Kontakte). Keine Artikelnummer und kein Präfix in Lexware ändern. Kein neuer regelmäßiger Lexware-Abruf. Wer Lexware-Artikel braucht, nimmt den vorhandenen Zwischenspeicher `ladeAlleLexware()` (`src/services/lexwareAlle.js`). Jeder Aufruf läuft über `src/services/lexware.js`.
4. **Datenbank:** Nur additive Migrationen: neue Tabellen, `ADD COLUMN IF NOT EXISTS`, `ADD INDEX IF NOT EXISTS`. Kein `DROP`, `RENAME`, `MODIFY`, kein Typwechsel, keine Daten löschen. Der Primärschlüssel `gas_artikel.artikel_nr` bleibt.
5. **Keine Fremdschlüssel auf `fahrer_*` und `gas_artikel`.** Neue Tabellen merken sich `artikel_id` (`gas_artikel.id`) und Belegnummern als Wert. So kann keine Warenwirtschafts-Tabelle einen Beleg der Fahrer-App oder das Löschen eines Artikels blockieren. Dass ein Artikel mit Buchungen nicht gelöscht wird, regelt ein neuer Sperrgrund in `sperrgruende()` (`src/services/artikelstamm.js`).
6. **Bestehende Antworten bleiben formgleich:** `/internal/artikel/shop-sichtbar`, alles unter `/api/fahrer*`, `/api/finance/orders`, `/recurring`, `/delivery-rhythm`, `/products`, `/customers`, `/price-tool`. Neues kommt in neue Routen unter `/api/wawi/…`.
7. **Fahrer-App-Code wird nicht geändert:** nichts unter `src/routes/api/fahrer/` und kein `src/services/fahrer*.js`. Die Warenwirtschaft **liest** deren Tabellen und importiert deren reine Funktionen. Einzige geplante Ausnahme ist PR 9 (eine WHERE-Bedingung in `artikel()`), und die braucht vorher Klaus' Ja.
8. **Buchen blockiert nie:** Lagerbuchungen entstehen in einem eigenen Abgleichlauf (Abschnitt 6.3), nicht in der Transaktion der Fahrer-App. Ein Fehler in der Warenwirtschaft darf nie dazu führen, dass ein Beleg abgelehnt wird oder eine Seite des Gashandels nicht lädt.
9. **Schalter:** Alles Neue hängt an Schaltern (Abschnitt 6.1), Standard aus. Dazu ein Not-Aus `WAWI_AUS=1` in der `.env`, das alle Läufe der Warenwirtschaft abschaltet. Neue Variablen nur in `.env.example`.
10. **Pool schonen:** Abgleichläufe arbeiten in kleinen Stapeln (höchstens 50 Belege je Lauf), eine Verbindung zur Zeit, kurze Transaktionen. Läuft ein Lauf noch, startet kein zweiter.
11. **Alte Seiten bleiben**, bis jede ihrer Funktionen in der neuen Seite geht. Erst dann leitet die alte Route um (Regel aus #602). Das betrifft vor allem „Bestände“ (Widmann).
12. **Einspielen macht Klaus** mit `scripts/deploy.sh`. Claude Code arbeitet nur im Repo, nie auf dem Server.

### 3.3 Schutz-Skript (kommt mit PR 0)

`scripts/wawi-schutz.sh` prüft den Unterschied des Branches zu `main` und bricht mit Fehler ab, wenn

- eine dieser Dateien geändert ist: `src/routes/api/finance/{shopClient,orders,recurring,delivery-rhythm,products,customers,price-tool,news,info-mail}.js`, `src/routes/internal/artikel.js`, `src/routes/api/fahrer/**`, `src/services/fahrer*.js`, `src/services/ser*.js`, `src/utils/ser*.js`, `src/services/lexware.js`, `src/services/lexwareAnlage.js`, `src/routes/api/content/shop-*.js`
- hinzugefügte Zeilen unter `src/` eines davon enthalten: `require('pg')`, `gasPool`, `createArticle(`, `updateArticle(`, ein `shopFetch(` mit `method:`
- eine neue `migration_*.sql` `DROP `, `RENAME `, ` MODIFY ` oder `DELETE FROM` enthält oder `ALTER TABLE fahrer_`

Eine freigegebene Ausnahme wird als `WAWI_AUSNAHME="pfad1 pfad2"` übergeben und steht mit Begründung im PR-Text. Das Skript läuft vor jedem PR, sein Ergebnis steht im PR-Text.

Zusätzlich prüft das Skript (strenger als oben, aus den Regeln 3.2 abgeleitet):

- Eine schreibende Methode (`method: 'POST'`, `PUT`, `PATCH`, `DELETE`) in hinzugefügten Zeilen einer Datei, die `shopFetch` benutzt, auch wenn die Optionen über mehrere Zeilen gehen. Ein `shopFetch(` mit `method:` in derselben Zeile schlägt immer an, auch mit `GET`: lesende Aufrufe kommen ohne Optionen aus.
- `REFERENCES fahrer_…` oder `REFERENCES gas_artikel` in einer neuen Migration (Regel 5, keine Fremdschlüssel).
- Jede Änderung an einer schon vorhandenen `migration_*.sql` (`deploy.sh` spielt eine Datei nur einmal ein, Änderungen kämen nie an).
- Kommentare (`-- …`) in Migrationen werden vor der Prüfung entfernt, damit „ändert nichts, kein DROP“ im Kopf nicht anschlägt.

Verglichen wird gegen `git merge-base main HEAD`, dazu der nicht eingecheckte Arbeitsstand und neue Dateien. Anderer Vergleichsstand mit `WAWI_BASIS=…`. Exit 0 = in Ordnung, 1 = Verstoß, 2 = Aufruffehler. Tests: `test/wawiSchutz682.test.js`.

---

## 4 Ist-Stand im Repo (vor dem Start gegenprüfen)

**Artikel.** Tabelle `gas_artikel`, Schlüssel `artikel_nr`, dazu seit #617 `id` (eindeutig, fortlaufend), `lexware_id`, `einheit`, `gruppe_id`. Typen: `F` Füllung, `P` Pfand/Leergut, `S` Nutzung (Lexware-Präfix NUTZUNG-, früher „Kaufflasche“; Spalte heißt weiter `kaufflasche_artikel_nr`), `V` Provision, `Z` Zubehör, `D` Dienstleistung (`src/utils/artikelstammAendern.js`). Felder für ADR, Füllmenge, `leergewicht_kg`, `preis_netto_cent`, `pfand_artikel_nr`, `kaufflasche_artikel_nr`, `shop_sichtbar`. Gruppenbaum `artikel_gruppe` mit den Sparten Gashandel, Zeltverleih, Technik und Event, Maschinenbau. Verlauf in `gas_artikel_aenderungen`, Einkaufspreise je Preisgruppe in `gas_ek_preis`.
Oberfläche: `client/src/components/pages/finance/ArtikelListe.jsx`, `ArtikelDetail.jsx` (Reiter Stammdaten, Flaschen, ADR und Gewicht, Preis, Einkauf, Verlauf), Unterordner `artikel/`.
Rechte: `artikel.lesen` (alle Mitarbeiter), `artikel.bearbeiten`, `artikel.einkauf`, `gashandel.preise`.

**Bestand heute.** Nur zwei Inseln: die Widmann-Zählung (`widmann_stock_items`, `_checks`, `_check_entries` mit `gezaehlt`, `reserviert`, Rechnung in `src/utils/widmannNachliefern.js`, Seiten desktop und mobil) und der Fahrzeugbestand einer Tour, gerechnet aus Ladeliste und Belegen (`rechneBestand()` in `src/services/fahrerBestand.js`, reine Funktion).

**Belege und Touren.** `fahrer_beleg` (Schlüssel `ls_nummer`, `belegart` LS oder BV, `tour_id`, `stopp_id`, `kunde_nr`, `storniert_am`, `korrigiert_am`), `fahrer_beleg_position` (`artikel_nr`, `geliefert`, `leergut`, dazu `geliefert_korr`, `leergut_korr` aus der Büro-Korrektur #669), `fahrer_tour` (`status`, `fahrzeug` als Freitext, `ladebasis_id`, `buero_check_am`), `fahrer_stopp` (`bestell_id` = Shop-Bestellung), `fahrer_stopp_position` (`soll_menge`, `soll_leergut`), `fahrer_ladebasis` (Rimsting Tyczka, Rimsting Drachengas, Hemhof, Seeon, Obing). Zuladungen unterwegs stehen als Ereignis `tour.zugeladen` in `fahrer_ereignis`.
Fertige Bausteine zum Wiederverwenden (importieren, nicht ändern): `rechneBestand`, `adrAngaben` (`fahrerLadeliste.js`), `geliefertJeArtikel`, `zuladungen`, `artikelFuerLadeliste` (`fahrerTourPlanung.js`), `istOffen`, `artikelNr`, `leergutAus`, `stoppAusBestellung` (`fahrerPlanung.js`).

**Bestellungen.** Kommen über `shopFetch('/admin/webshop-orders…')`. `src/services/bestellMitteilungen.js` fragt sie schon jede Minute ab. Lieferrhythmus und Daueraufträge: `/admin/delivery-rhythm`, `/admin/recurring-orders`. Welche Felder kommen, zeigen `DeliveryRhythm.jsx`, `RecurringOrders.jsx` und `Orders.jsx`.

**Zeltverleih.** `src/services/rentman.js` liest Rentman: `materialLaden()` (rund 1600 Zeilen aus `/projectequipment`, dazu `/equipment` und Ordner, 10 Minuten Cache), `zeltProjekte()`, `belegungVon()` (fest, vorläufig, annulliert). Der Zeltplaner hat einen eigenen Katalog `zelt_objekte` (Länge, Tiefe, Personen, Sitzplatz, rund, Farbe).

**Mitteilungen.** `notify()` in `src/services/mitteilungen.js`, Arten in `ARTEN`, Push optional.

**Arbeitsweise im Repo.** Reine Funktionen ohne Datenbank, Router als Fabrik mit übergebenem `store`, Tests mit `node --test` unter `test/`. Migrationen als `migration_<thema>_<ticket>.sql` im Hauptordner, idempotent; `scripts/deploy.sh` spielt neue Dateien genau einmal ein (Tabelle `schema_migrations`, Schlüssel ist der Dateiname). Bausteine der Oberfläche: `client/src/components/ui` (`Panel`, `Tag`, `Tabs`, `SelectionBar`, `GasCylinder`, `AdrPlate`), Farben als Variablen in `client/src/styles/global.css`, hell und dunkel. Das Berechtigungsmodell steht doppelt und muss gleich bleiben: `src/utils/permissions.js` und `client/src/utils/permissions.js`.


### 4.1 Abweichungen und Ergänzungen (geprüft mit PR 0, 11.12.2026)

Alles in Abschnitt 4 stimmt mit dem Code bei `29d0b06` überein, bis auf diese Punkte:

| Stelle | Befund | Folge für spätere PRs |
|---|---|---|
| `leergutAus` (`fahrerPlanung.js`) | wird **nicht exportiert**, nur intern von `stoppAusBestellung()` benutzt | Bestelltes Leergut über `stoppAusBestellung(b).positionen[].leergut` holen; die Datei nicht ändern |
| Leergut-Regel #645 (`fahrerLadeliste.js`) | steckt in der **nicht exportierten** Funktion `erwartetesLeergut()`; exportiert sind nur `rechneLadeliste`, `adrLuecken`, `adrAngaben`, `GRENZE` | Die Schlüsselregel ist eine Zeile (`pfand_artikel_nr` sonst die Füllung selbst, nur wenn Pfand- oder Nutzungsflasche gesetzt). PR 2 bildet sie in einer eigenen reinen Funktion nach und prüft sie per Test gegen `rechneLadeliste(…).leergut`, damit beide gleich bleiben. Ein Export in `fahrerLadeliste.js` wäre eine Ausnahme vom Schutz-Skript |
| `geliefertJeArtikel`, `zuladungen`, `artikelFuerLadeliste` (`fahrerTourPlanung.js`) | keine reinen Funktionen, sondern **Datenbank-Abfragen** über `getPool()` (je eine Verbindung, nur lesen) | dürfen im Abgleichlauf benutzt werden, zählen aber gegen den Pool (Regel 10); für Tests die reinen Teile getrennt halten |
| `artikel()` (`fahrerTouren.js`) | liest `aktiv = 1` **und zusätzlich inaktive Artikel, die in geladenen Touren noch vorkommen** (#552) | PR 9: die neue Bedingung muss diesen zweiten Zweig mit abdecken |
| Sparten in `artikel_gruppe` | werden **nicht per Migration** vorbelegt (`migration_artikel_id_617.sql` legt keine Gruppen an), sondern vom Import `src/services/stammAusLexware.js` aus den Lexware-Präfixen (`RZ` Zeltverleih, `RT` Technik und Event, `RM` Maschinenbau, `src/utils/lexwareArtikelAnalyse.js`) | `lager_ort.sparte_gruppe_id` nicht fest vorbelegen; Sparte zur Laufzeit über den Namen der obersten Gruppe suchen |
| `zelt_objekte` | **keine Migration im Repo**; die Tabelle wird nur von `src/routes/api/zeltverleih/objekte.js` gelesen und geschrieben | vor PR 10 die Spalten am echten Server nachsehen lassen (Klaus), nichts annehmen |
| `stammNeuAusLexware.js` | liegt unter `src/services/` (nicht `src/utils/`) | nur Pfadangabe |
| BV-Beleg und Lagerort | `fahrer_beleg.geraet_id` ist Pflicht; `fahrer_geraet.rolle` kennt seit #516 auch `lager` (korrigiert mit PR 2, in PR 0 übersehen) | Zuordnung Gerät → Lagerort über `lager_ort.geraet_id` (wie in 6.2 geplant), ohne Zuordnung `standard_lager_id`; die Auswahl in den Einstellungen zeigt Geräte mit Rolle `lager` |
| Rückladung „laut `rechneBestand()`“ (6.3) | `rechneBestand()` kappt voll und Leergut auf mindestens 0 (mehr geliefert als geladen ergibt 0, nicht minus) | Rückladung ungekappt aus denselben Zeilen wie das Journal (Ladung + Zuladung + Lieferscheine und Quittungen der Tour, #736), damit das Fahrzeug nach dem Büro-Check sicher auf null steht; weicht sie von `rechneBestand()` ab, steht das als Hinweis am Tour-Abgleich (PR 3) |
| Reservierung „erfüllt“ (6.4) | Vorgabe: sobald ein Beleg zum Stopp oder zur Bestellung gebucht ist | Tour-Reservierung ist erfüllt, sobald die Tour `unterwegs` ist: die Ladung steht dann schon als Umlagerung im Journal (PR 3), sonst zählte die Ware doppelt. Shop-Reservierung: erfüllt, wenn die Bestellung als „ausgeliefert“ vermerkt ist, vor dem Stichtag liegt oder aus der Liste fällt (PR 4, #732) |
| Fälligkeit Shop-Bestellung (6.4) | `webshop_orders` hat kein Lieferdatum (`delivery_date` gibt es nur bei `quick_orders`) | fällig am Bestelltag (PR 4) |
| Lieferrhythmus (6.4) | `/admin/delivery-rhythm` liefert je Kunde nur die nächste **Woche** (`next.week`, `next.monday`) und die „übliche Bestellung“; ausgelöst wird freitags von Hand, die Mengen lassen sich dabei ändern, danach ist es eine normale Shop-Bestellung | kein sicherer Termin: Teil weggelassen, Entscheidung bei Klaus (PR 4) |
| Pflegeliste „ohne Bild“ (PR 5) | Artikelbilder (`artikel_bild`) kommen erst mit PR 8; die Shop-Bilder bleiben laut 6.6 getrennt | Pflegeliste in PR 5 mit Leergewicht und Lagerort; „ohne Bild“ kommt mit PR 8 dazu |
| Warnung einmal je Unterschreitung (6.5) | Melde- und Mindestbestand sind zwei Schwellen | je Artikel und Ort eine offene Warnung; Mitteilung beim Erreichen des Meldebestands und noch einmal beim Unterschreiten des Mindestbestands, nicht beim Zurückfallen; ab 4 neuen auf einmal eine Sammel-Mitteilung je Bereich (PR 5) |
| Einstand beim Eigenverbrauch (PR 6) | `artikel_ek_preis` kommt erst mit PR 8 | Einstand nur aus der Preisgruppe (`gas_ek_preis`: Propan je kg × `kg_fuellung`, Motogas je Füllung) zum Tag der Buchung, an den Abgangszeilen von Eigenverbrauch und Schwund; sonst leer. Sichtbar nur mit `artikel.einkauf` (Journal und CSV) |
| Schwund „davon defekt“ (PR 6) | Mengenfeld ohne eigene Spalte im Journal | zwei Zeilen je Artikel, Grund „Schwund: …“ und „Defekt: …“; Projekt steht im Beleg-Feld |
| Entnahme am Handy: Lagerort (PR 6) | Mockup ohne Lagerort | Standard-Lager vorgewählt, Auswahl nur bei mehreren gezählten Lagern und Außenlagern; Fahrzeuge nicht |
| Inventur ohne Differenz (PR 7) | 6.6: Inventur als eigene Tabelle | jede Zählung steht in `lager_inventur`, auch ohne Differenz (wie jede Widmann-Zählung). Gebucht wird weiter nur die Differenz |
| Widmann „reserviert“ (PR 7) | Reservierungen kommen aus Shop, Tour oder von Hand | „davon reserviert“ bei der Zählung an Außenlagern wird eine Reservierung von Hand (`quelle_ref` `zaehlung-<Ort>`, fällig in 7 Tagen); die nächste Zählung ersetzt sie, 0 hebt sie auf |
| Umleitung der Widmann-Seite (PR 7) | „erst dann Umleitung“ | hinter dem Schalter `widmann_neu` (Standard aus); Funktionsliste in `docs/warenwirtschaft/widmann-funktionsliste.md` zum Abhaken im Betrieb |
| Eigener Einkaufspreis (PR 8) | 6.6: `artikel_ek_preis` | in ganzen Cent, Basis Stück, kg, Liter oder Meter. Er geht im Einstand **vor** der Preisgruppe (`gas_ek_preis`). Ein Preis je kg oder Liter lässt sich nur umrechnen, wenn der Artikel eine Füllung in kg bzw. eine Füllmenge in Litern hat, sonst gilt die Gruppe |
| Flaschenkonto (PR 8, #517) | Veränderung seit `buchen_ab` und Anfangsstand von Hand | eigene Tabelle `lager_flaschenkonto_start` (je Kunde und Pfandartikel, Stichtag, jüngste Zeile gilt). Mit Anfangsstand zählen nur Buchungen ab dem Stichtag, ohne alle. Sitzt in der Kundenansicht unter „Lieferscheine und Barverkäufe“ (keine Reiter in `Customers.jsx`); lesen mit `gashandel` oder `lager.buchen`, setzen mit `lager.buchen` |
| Schalter Flaschenkonto (#685, 14.12.2026) | – | #517 zurückgewiesen (Kunden verkaufen weiter, Saldo nicht aussagekräftig). Das Flaschenkonto hängt am eigenen Schalter `flaschenkonto` (Standard aus): aus = Block in der Kundenansicht weg, `/flaschenkonto*` antwortet 409. Die Buchungen am Zähler „Beim Kunden“ laufen weiter, beim Einschalten ist der Stand vollständig |
| Artikelbilder (PR 8) | 6.6 | getrennt von den Shop-Bildern, Ablage `ARTIKEL_BILD_DIR`; Bilder lesen alle mit `artikel.lesen`, auch bei ausgeschalteter Warenwirtschaft (gehören zum Stamm). Löschen ist weich (`_geloescht`) |
| Rentman `FESTE_STATUS` | `[3, 4, 5, 6, 1001, 1002, 1003]`, enthält also „Retour“ (6) | bestätigt die eigene engere Liste für PR 11 (3, 4, 5) |
| `gas_artikel.gruppe_id` | hat einen Fremdschlüssel **von** `gas_artikel` auf `artikel_gruppe` | unkritisch; Regel 5 verbietet nur Fremdschlüssel **auf** `gas_artikel` |


Entscheidungen von Klaus nach PR 7 (11.12.2026):

1. Widmann-Abweichungen (Reihenfolge, Verlauf für alle lesbar, leeres Feld = nicht gezählt) bleiben so; Klaus zählt Widmann jede Woche Dienstag/Mittwoch am Handy.
2. Lieferrhythmus: vorerst keine Reservierung vor dem Senden. Für Tyczka (Propan, Motogas) gibt es noch keine Bestände.
3. Wareneingang „Beim Füllen“: Randl füllt nicht selbst, Leere gehen zur Füllstelle, Volle kommen zurück (Tausch). Wird mit dem ersten Bestand (voraussichtlich März 2027) entschieden; bis dahin bleibt das Verhalten aus PR 1.
4. Nachträglich gebuchte Tage wirken um 12:00: bestätigt.

Bestätigt ohne Abweichung: alle genannten Dateien und Tabellen, `pg` nur in `customers.js` und `ser-customer-push.js`, Pool mit 10 Verbindungen, Lexware-Abstand 1000 ms, `/internal/artikel/shop-sichtbar`, Typen `F P S V Z D`, `KEIN_BESTAND = Z D V`, Belegspalten inklusive Korrektur #669 und Büro-Check #639, Tourstatus `entwurf freigegeben unterwegs beendet storniert`, die fünf Ladebasen (die fünfte heißt „Obing (neue Firma)“), Bestell-Poller jede Minute, `notify()` und `ARTEN`, `materialLaden()` mit 10 Minuten Cache und ohne Bestandsabfrage, Rechte und Reiter im Artikeldetail, `Customers.jsx` ohne Reiter, `Schnellaktionen.jsx` in `client-mobile`, 25 Dateien unter `src/` lesen `gas_artikel`.

---

## 5 Zielbild

### 5.1 Menü „Warenwirtschaft“

Ersetzt den Abschnitt „Artikel“ in `Sidebar.jsx`. Sichtbar, sobald der Schalter `aktiv` gesetzt ist; bis dahin bleibt alles wie heute.

| Seite | Route | Inhalt | Recht |
|---|---|---|---|
| Übersicht | `/wawi` | Kennzahlen, „Zu erledigen“, Unterwegs, letzte Buchungen | `artikel.lesen` |
| Artikel | `/gashandel/artikel/liste` (bleibt) | heutige Liste, dazu Spalten Bestand und Verfügbar, Ansicht „Bilder“ | wie heute |
| Bestände | `/wawi/bestand` | je Lagerort: voll, Leergut, reserviert, verfügbar, Mindest, Melde | `artikel.lesen` |
| Buchungen | `/wawi/buchungen` | neue Buchung und Journal | lesen `artikel.lesen`, buchen `lager.buchen` |
| Reservierungen | `/wawi/reservierungen` | offene Reservierungen, nicht gedeckte zuerst | `artikel.lesen` |
| Vermietung | `/wawi/vermietung` | Belegung im Zeitraum (frei erst mit gezähltem Bestand), unterwegs, Rücknahme | `zeltverleih.projekte` |
| Einkauf | `/wawi/einkauf` | unter Mindest- oder Meldebestand, Bestellvorschlag | `lager.buchen` |
| Einstellungen | `/wawi/einstellungen` | Lagerorte, Schalter, Schwellen, Felder | `lager.einstellungen` |

Die Seiten Kunden, Bestellungen, Lieferrhythmus, Disposition, Belege bleiben im Gashandel und werden nicht umgebaut.

### 5.2 Rechte (neu, in beiden `permissions.js`)

| Recht | Erlaubt | Vorschlag |
|---|---|---|
| `lager.buchen` | Wareneingang, Abgang, Umlagerung, Schwund, Bestellvorschlag | Backoffice, Gashandel, Zeltverleih |
| `lager.entnahme` | Eigenverbrauch buchen | Rolle Mitarbeiter (alle) |
| `lager.inventur` | Zählen, Differenz buchen | Backoffice, Gashandel |
| `lager.einstellungen` | Einstellungsseite | nur Geschäftsführung |

Geschäftsführung hat über `ALL_AREAS` automatisch alles.

### 5.3 Begriffe, die überall gleich gerechnet werden

- **Voll:** Summe der Buchungen mit Zustand `voll` an einem Lagerort. Geführt am Füllungs-Artikel.
- **Leergut:** Zustand `leer`. Geführt am Pfandartikel der Füllung; hat die Füllung keinen, an der Füllung selbst. Das ist dieselbe Regel wie in der Ladeliste (#645). Dafür die vorhandene Logik verwenden, nicht neu schreiben.
- **Defekt (#734):** Zustand `defekt`, geführt an der Füllung (auch wenn Pfand keinen Bestand führt). Zählt nie als verfügbar und nie als Leergut. Zugang durch „Tausch defekt“ oder Inventur, Abgang durch „Defekte an Lieferant“.
- **Stück:** Zustand `stueck` für alles ohne Flaschenkreislauf (Zubehör, Material, Mietartikel).
- **Reserviert:** Summe offener Reservierungen. Mindert nie den Bestand.
- **Verfügbar** = Voll (oder Stück) minus reserviert. Darf negativ sein und wird dann rot gezeigt.
- **Bestand führen** ist eine Entscheidung je Artikel: Spalte `bestand_fuehren` an `gas_artikel` (additiv; leer, 1 oder 0). Leer heißt Regel nach Typ: `F`, `P`, `S`, `Z` ja, `D`, `V` nein, neue Typen offen, bis jemand entscheidet. Ohne Bestandsführung gibt es für den Artikel keine Buchung, keinen Bestand, keine Reservierung und keine Warnung. Eine reine Funktion `fuehrtBestand(artikel)` ist die einzige Stelle, die das beantwortet.
- Artikel der Typen `D` und `V` haben keinen Bestand (wie `KEIN_BESTAND` in `fahrerBestand.js`, dort zählt auch `Z` nicht zum Fahrzeugbestand; im Lager wird `Z` geführt).

---

## 6 Datenmodell und Abläufe

Alle Tabellen neu, `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`, `CREATE TABLE IF NOT EXISTS`. Spaltennamen deutsch wie im Rest des Repos. Die Skizzen zeigen den Kern, Details ergeben sich beim Bauen.

### 6.1 Schalter: `wawi_einstellung`

Aufbau wie `fahrer_einstellung` (`schluessel`, `wert`, `geaendert_von`, `geaendert_am`).

| Schlüssel | Standard | Wirkung |
|---|---|---|
| `aktiv` | `0` | Menü „Warenwirtschaft“ sichtbar |
| `buchen_auto` | `0` | Abgleichlauf bucht aus Belegen und Touren |
| `buchen_ab` | leer | Zeitpunkt, ab dem Belege gebucht werden. Leer = nichts buchen. Ältere Belege werden nie nachgebucht |
| `reservieren_auto` | `0` | Reservierungen aus Bestellungen und Touren |
| `warnen` | `0` | Mitteilung bei Minderbestand |
| `standard_lager_id` | leer | Lagerort für Reservierungen und den Lagerverkauf |
| `vorlauf_tage` | `7` | Vorlauf für den Lieferrhythmus |
| `nicht_gas_artikel` | `0` | Übernahme von Lexware-Artikeln außerhalb des Gashandels in den Stamm (erst ab PR 9) |

`WAWI_AUS=1` in der `.env` schlägt alle Schalter.

### 6.2 Lagerorte und Journal

```sql
lager_ort (
  id, schluessel VARCHAR(40) UNIQUE, name VARCHAR(80),
  art ENUM('lager','aussenlager','fahrzeug','lieferant','zaehler'),
  sparte_gruppe_id INT NULL,        -- artikel_gruppe, oberste Ebene
  ladebasis_id INT NULL,            -- fahrer_ladebasis.id, als Wert
  fahrzeug VARCHAR(40) NULL,        -- Text wie in fahrer_tour.fahrzeug
  geraet_id INT NULL,               -- Lager-Tablet (fahrer_geraet.id), als Wert
  aktiv, sortierung, erstellt_am
)

lager_bewegung (
  id BIGINT, vorgang_id CHAR(36),   -- fasst die Zeilen einer Buchung zusammen
  gebucht_am DATETIME,              -- Serverzeit
  wirksam_am DATETIME,              -- fachliche Zeit, bei Belegen die Gerätezeit
  art ENUM('eingang','abgang','umlagerung','eigenverbrauch','inventur','schwund','ruecknahme','korrektur','tausch'),
  artikel_id INT, artikel_nr VARCHAR(16),   -- beide als Wert, artikel_nr als Abbild zum Lesen
  lager_ort_id INT,
  zustand ENUM('voll','leer','stueck','defekt'),
  menge DECIMAL(10,2),              -- mit Vorzeichen
  kunde_nr VARCHAR(20) NULL,        -- nur für den Zähler „beim Kunden“
  quelle ENUM('hand','beleg','tour','inventur'),   -- aus Rentman entsteht keine Buchung
  quelle_ref VARCHAR(60) NULL,      -- LS-/BV-Nummer oder Tour-ID
  bereich VARCHAR(40) NULL, zweck VARCHAR(200) NULL, grund VARCHAR(200) NULL,
  einstand_cent INT NULL,           -- Einkaufspreis zum Zeitpunkt, wenn bekannt
  von_id INT NULL, von_name VARCHAR(255) NULL,
  KEY (artikel_id, lager_ort_id, zustand), KEY (quelle, quelle_ref), KEY (wirksam_am), KEY (kunde_nr)
)
```

- Eine Umlagerung sind zwei Zeilen mit gleicher `vorgang_id`: minus am einen Ort, plus am anderen.
- Journalzeilen werden nie geändert oder gelöscht. Aufheben geht nur durch Gegenbuchung.
- Der Bestand wird abgefragt (`SUM(menge) GROUP BY artikel_id, lager_ort_id, zustand`), nicht in einer zweiten Tabelle mitgeführt.
- Lagerorte der Art `lieferant` (Ladebasen bei Tyczka und Drachengas) haben keinen eigenen Bestand: Wer dort lädt, holt direkt vom Lieferanten. Die Umlagerung von dort aufs Fahrzeug ist zugleich der Wareneingang.
- Lagerorte der Art `zaehler` sind „beim Kunden“ und „beim Füllen“. Sie erscheinen in der Übersicht, aber nicht als Lager.
- Vorbelegung in der Migration: je Ladebasis ein Lagerort (Art nach Name: „Rimsting …“ = `lieferant`, sonst `lager`), dazu „Widmann“ (`aussenlager`), „Beim Kunden“ und „Beim Füllen“ (`zaehler`). Fahrzeuge legt Klaus in den Einstellungen an und ordnet ihnen den Fahrzeug-Text der Touren zu. Tour ohne zugeordnetes Fahrzeug: wird nicht gebucht und steht unter „Zu erledigen“.

### 6.3 Automatisches Buchen: Abgleichlauf statt Eingriff

Ein Lauf `src/services/wawiAbgleich.js`, jede Minute per `node-cron`, nur wenn `buchen_auto = 1` und `buchen_ab` gesetzt. Er ändert nichts an Fahrer-Tabellen. Prinzip: **Soll gegen Ist je Quelle.**

1. Für jeden Beleg, der seit `buchen_ab` eingegangen ist und sich seit dem letzten Lauf geändert haben kann (neu, `korrigiert_am`, `storniert_am`), das Soll an Bewegungen aus dem heutigen Stand des Belegs rechnen.
2. Das Ist sind die vorhandenen Journalzeilen mit `quelle = 'beleg'` und `quelle_ref = ls_nummer`, summiert je Artikel, Ort, Zustand.
3. Gebucht wird die Differenz. Stimmt alles, passiert nichts. Damit ist der Lauf beliebig oft wiederholbar, holt Ausfälle von selbst nach und deckt Korrektur (#669) und Storno ab, ohne dass die Fahrer-App etwas davon weiß.

Soll je Beleg (Mengen: `geliefert_korr` vor `geliefert`, `leergut_korr` vor `leergut`; stornierter Beleg = alles null):

| Beleg | Voll | Leergut | Beim Kunden |
|---|---|---|---|
| LS (Tour) | minus am Fahrzeug der Tour | plus am Fahrzeug | plus geliefert, minus Leergut, mit `kunde_nr` |
| BV (Lager-Tablet) | minus am Lagerort des Geräts, sonst `standard_lager_id` | plus dort | nichts (Barverkauf ohne Kundenkonto) |
| BV (Quittung von der Tour, #736) | minus am Fahrzeug der Tour | plus am Fahrzeug | nichts |

Bis #736 gingen Quittungen von der Tour vom Lager ab. Schon gebuchte bleiben dort stehen, und die Rückladung ihrer Tour lässt sie aus. War die Ladebasis ein anderes Lager, steht das als Hinweis am Tour-Abgleich.

Soll je Tour (`quelle = 'tour'`, `quelle_ref = Tour-ID`), gleiche Differenz-Logik:

| Auslöser | Bewegung |
|---|---|
| Tour steht auf `unterwegs` oder später | Ladung: Soll-Mengen der nicht stornierten Stopps von der Ladebasis aufs Fahrzeug (voll) |
| Ereignisse `tour.zugeladen` | Zuladung: voll von der Ladebasis aufs Fahrzeug, abgegebenes Leergut vom Fahrzeug zur Ladebasis |
| `buero_check_am` gesetzt („Fahrzeug abgeladen“) | Rest laut `rechneBestand()`: voll und Leergut vom Fahrzeug zurück zur Ladebasis. Wird der Büro-Check gelöscht, bucht die Differenz das zurück |

Seit #727 geht eine Tour nur mit Fahrzeug und Ladebasis in die Freigabe. Das Fahrzeug kommt aus den aktiven Lagerorten der Art `fahrzeug` (gespeichert wird weiter deren Text). Fehlt es an einer Tour, die schon unterwegs oder beendet ist, trägt das Büro es nach; der Fingerabdruck ändert sich, und der Abgleich bucht nach. Wurde die Ladebasis nach dem Tourstart gezählt, warnt die Disposition vorher (`src/utils/tourFahrzeug.js`).

Dazu reine Funktionen `sollAusBeleg(beleg, positionen, artikel, orte)`, `sollAusTour(…)`, `differenz(soll, ist)` mit Tests. Artikel der Typen `D` und `V` und Positionen ohne `artikel_nr` erzeugen keine Bewegung. Fehlt eine Zuordnung (Fahrzeug, Lagerort), wird der Beleg übersprungen, gezählt und unter „Zu erledigen“ genannt; der Lauf läuft weiter.

Getauschte Defekte einer Tour (#734): `sollAusTour` nimmt sie als `tausche` und rechnet sie in die Rückladung, unbenutzte volle als `voll`, kaputte als `defekt`. Die Daten liefert erst der Empfang vom Tablet (#734, PR 3); bis dahin ist die Liste leer.

Bevor an einem Lagerort automatisch gebucht wird, braucht er eine **Anfangsinventur**. Bis dahin zeigt die Bestandsseite „noch nicht gezählt“ statt einer Zahl.

### 6.4 Reservierungen

```sql
lager_reservierung (
  id, artikel_id, artikel_nr, lager_ort_id, menge DECIMAL(10,2), faellig_am DATE,
  quelle ENUM('shop','rhythmus','tour','hand'), quelle_ref VARCHAR(60),
  kunde_nr VARCHAR(20) NULL, kunde_name VARCHAR(160) NULL,
  status ENUM('offen','erfuellt','verfallen','aufgehoben'),
  erstellt_am, geaendert_am, von_name,
  UNIQUE (quelle, quelle_ref, artikel_id)
)
```

Lauf alle 5 Minuten, wenn `reservieren_auto = 1`:

- **Shop:** offene Bestellungen per GET wie in `bestellMitteilungen.js`, offen nach `istOffen()`, Artikel nach `artikelNr()`. Eine Zeile je Bestellung und Artikel.
- **Tour:** Stopps geplanter Touren (`entwurf`, `freigegeben`). Hat ein Stopp eine `bestell_id`, ersetzt die Tour-Reservierung die Shop-Reservierung derselben Bestellung, damit nichts doppelt zählt.
- **Lieferrhythmus:** nur wenn aus der Antwort von `/admin/delivery-rhythm` ein nächster Termin und Mengen sicher ablesbar sind. Dann ab `vorlauf_tage` vor dem Termin. Sonst diesen Teil weglassen und im PR sagen, was fehlt. Nichts raten.
- **Erfüllt:** sobald ein nicht stornierter Beleg zum Stopp oder zur Bestellung gebucht ist. **Verfallen:** Reservierung von Hand, 3 Tage nach Fälligkeit.
- **Nicht gedeckt:** Menge größer als verfügbar am Lagerort. Erscheint oben auf der Seite und unter „Zu erledigen“. Die Warenwirtschaft ändert die Bestellung nicht, sie zeigt nur.

### 6.5 Minderbestand

```sql
lager_schwelle (artikel_id, lager_ort_id, mindest DECIMAL(10,2) NULL, melde DECIMAL(10,2) NULL, PRIMARY KEY (artikel_id, lager_ort_id))
lager_warnung  (id, artikel_id, lager_ort_id, stufe ENUM('melde','mindest'), seit DATETIME, erledigt_am DATETIME NULL)
```

Geprüft wird nach jedem Abgleichlauf und nach jeder Buchung von Hand, gegen **verfügbar**. Gewarnt wird einmal je Unterschreitung (offene Zeile in `lager_warnung`), nicht bei jeder Buchung. Neue Art `lager_minderbestand` in `ARTEN`, Empfänger über den Bereich der Sparte. Mietartikel haben keine Schwelle.

### 6.6 Weitere Tabellen (jeweils im PR, der sie braucht)

- `lager_inventur`, `lager_inventur_zeile` (Soll, gezählt voll, gezählt leer, Differenz, Grund)
- `artikel_bild` (Artikel, Datei, Vorschau, Reihenfolge, Vorschaubild ja/nein). Ablage außerhalb von `public_html` in `ARTIKEL_BILD_DIR`, Muster wie `src/services/metallDatei.js` (multer, sharp, Vorschau 640 px). Die Bilder des Shops (`shop-images`) bleiben davon getrennt
- `artikel_ek_preis` (Artikel, Lieferant, Preis in Cent, Basis Stück/kg/l/m, gültig ab) für alles, was keine Preisgruppe in `gas_ek_preis` hat. Einstand eines Artikels: eigener Preis, sonst Preisgruppe mal Füllmenge (`preisAm()`)
- `artikel_feld`, `artikel_feld_typ`, `artikel_feld_wert` (eigene Zusatzfelder je Artikeltyp)
- `artikel_stueckliste` (Artikel, abhängiger Artikel, Menge, Regel `fest`/`je_feld`/`je_rahmen`/`je_meter`/`je_qm`, optional). Beide Seiten sind Stamm-Artikel, zum Beispiel Zeltheizung zieht Propan. Die Einzelteile eines Zelts stehen nicht hier: Sie kommen über die Zuordnung aus dem Rentman-Set
- `artikel_verknuepfung` (Artikel, `zelt_objekt_id`, `rentman_equipment_id`, Rentman-Code). Ein Zelt-Artikel zeigt auf ein Rentman-Set, Einzelware auf ein Rentman-Material
- `lager_bestellung`, `lager_bestellung_position` (Bestellvorschlag, den jemand bestätigt hat)

### 6.7 Rentman: eine Stelle, austauschbar

Die Warenwirtschaft fragt Rentman nie direkt. Sie fragt einen eigenen Dienst `src/services/wawiBelegung.js` mit einer schmalen Schnittstelle, etwa `belegungImZeitraum(von, bis)` (je Material: Name, Ordner, höchste gleichzeitige Belegung, Projekte) und `unterwegs()`. Heute holt dieser Dienst seine Daten über `src/services/rentman.js` (nur lesen, vorhandener Cache). Fällt Rentman eines Tages weg, wird nur dieser eine Dienst auf eine andere Quelle umgestellt; Seiten, Routen und Tabellen bleiben.

- Rückgabe in eigenen Begriffen (Material, Menge, von, bis, Projektname), keine Rentman-Feldnamen nach außen.
- `artikel_verknuepfung.rentman_equipment_id` ist eine Zuordnung, die fehlen darf. Kein Artikel, keine Buchung und kein Bestand hängt daran.
- Der Bestand in Rentman (`/stockmovements` und Bestandsfelder am Material) wird nicht abgefragt.
- Aus Rentman entsteht keine Lagerbuchung. Vermieten ändert den Bestand nicht: frei im Zeitraum = gezählter Bestand im Portal minus belegt.

---

## 7 Seiten im Einzelnen

Sollbild ist das Mockup „Randl OS – Warenwirtschaft“ (Artboards 1 bis 10 und 12 bis 15; Artboard 11 „Auswertung“ entfällt). Die folgenden Angaben reichen zum Bauen, falls das Mockup nicht vorliegt. Aussehen: vorhandene Bausteine und Variablen, hell und dunkel.

**Übersicht.** Vier Kennzahlen: Artikel unter Mindestbestand, reserviert in den nächsten 7 Tagen, unterwegs in Miete (ab PR 11), heute gebucht (davon automatisch). „Zu erledigen“ mit Link je Zeile: unter Mindestbestand, nicht gedeckte Reservierung, übersprungene Belege, Lagerort ohne Anfangsinventur, Inventur überfällig, Artikel ohne Leergewicht, ohne Bild, ohne Lagerort. „Unterwegs“: Fahrzeuge mit voll und Leergut. „Letzte Buchungen“: sechs Zeilen.

**Bestände.** Oben die Lagerorte als Auswahl mit Zahl der Warnungen. Tabelle des gewählten Orts: Artikel (mit `GasCylinder`), Voll, Leergut, Reserviert, Verfügbar, Mindest, Melde, Stand (in Ordnung, Meldebestand, x unter Mindest). Daneben Flaschenkreislauf eines Artikels (voll am Lager, beim Kunden, Leergut, beim Füllen) und die letzten Inventuren. Knopf „Inventur starten“.

**Buchungen.** Formular „Neue Buchung“ mit sechs Arten. Je Art eigene Felder, darunter Positionen (Artikel, zwei Mengen, „Bestand danach“), rechts „Was diese Buchung bewirkt“ als Vorschau vor dem Buchen.

| Art | Felder | Mengen | Wirkung |
|---|---|---|---|
| Wareneingang | Lieferant, Lieferschein, Lagerort, zu Bestellung | voll erhalten, Leergut mitgegeben | voll plus am Lager, Leergut minus am Lager und plus „beim Füllen“ |
| Abgang | Kunde, Beleg, Lagerort, Datum | voll abgegeben, Leergut zurück | voll minus, Leergut plus |
| Umlagerung | von, nach, Anlass, Datum | voll, Leergut zurück, Defekt mitgenommen | zwei Zeilen je Zustand; Defekte gehen in Richtung der Ware |
| Eigenverbrauch | für Bereich, Zweck, Lagerort, entnommen von | voll entnommen, Leergut zurück | voll minus, Leergut plus, Einstand wird dem Bereich zugerechnet |
| Inventur | Lagerort, gezählt von, Datum | gezählt voll, gezählt leer, gezählt defekt | nur die Differenz zum Soll; ein leeres Feld bleibt ungezählt |
| Schwund und Defekt | Grund, Projekt, Lagerort | Menge, davon defekt | minus, auch „davon defekt“ ist ganz ausgebucht |
| Tausch defekt (#734) | Kunde, Beleg, Lagerort | voll hingestellt, defekt zurück | voll minus, defekt plus; ohne Preis, nicht an Lexware |
| Defekte an Lieferant (#734) | Lieferant, Beleg, Lagerort | Defekte abgegeben | defekt minus; im Journal Art „Abgang“ |

Darunter das Journal: Wann, Art, Artikel, Menge, Lagerort, Auslöser, Wer. Filter Zeitraum, Artikel, Lagerort, Bereich, Quelle (alle, automatisch, von Hand). Export als CSV.

**Eigenverbrauch am Handy** (`client-mobile`, Eintrag in `Schnellaktionen.jsx`): Bereich wählen (Zeltverleih, Maschinenbau, Gashandel, Verwaltung), Artikel suchen, „oft entnommen von <Bereich>“ mit Plus und Minus, Zweck, Haken „leere Flasche gleich zurückgestellt“, Knopf „Entnahme buchen“. Gebucht wird auf den angemeldeten Mitarbeiter.

**Reservierungen.** Vier Zähler (offene Aufträge, reserviert 7 Tage, auf Tour, heute geliefert). Tabelle: Fällig, Auslöser, Kunde, Artikel und Menge, Lagerort, Stand. Nicht gedeckte Zeilen rot mit „x verfügbar“. Knopf „Von Hand reservieren“. Kasten „Wann reserviert wird“.

**Artikel.** Die heutige Liste und Detailseite bleiben. Neu in der Liste: Spalten Bestand und Verfügbar (mit „min.“ darunter), Filter Lagerort und „nur unter Mindestbestand“, Umschalter Liste/Bilder. Neu im Detail: Reiter „Bestand“ (je Lagerort, „Reserviert für“), Reiter „Bilder“, im Reiter „Verlauf“ zusätzlich die Bewegungen des Artikels, im Reiter „Einkauf“ der eigene Einkaufspreis mit „gültig ab“. Der Reiter „Preis“ bleibt, wie er ist: Verkaufspreise schreiben weiter über das vorhandene Preis-Tool.

**Vermietung** (PR 11). Zeitraum von/bis, Haken „mit Auf- und Abbau“, Filter nach Rentman-Ordner. Tabelle: Material, belegt (höchste gleichzeitige Menge im Zeitraum), Projekte. Die Spalten Bestand, Balken und frei aus dem Mockup erscheinen je Zeile erst, wenn das Material einem Stamm-Artikel zugeordnet ist (PR 13), der Bestand führt und im Portal gezählt wurde; sonst steht dort „nicht gezählt“. Der Bestand aus Rentman wird nie gezeigt. Abweichend vom Mockup gibt es keine Spalte „vorläufig“ (Entscheidung Klaus 11.12.2026, siehe PR 11). Daneben „Unterwegs und zurück“. Darunter „Rücknahme prüfen“ je Projekt: raus, zurück, fehlt, defekt.

**Widmann-Zählung entfernt** (15.12.2026, Klaus): alte Seite „Bestände“ (`/finance/widmann-bestand`), Kachel und Menü „Widmann zählen“ am Handy, Schalter `widmann_neu` und die Übernahme der Widmann-Liste sind weg. Die Tabellen der alten Widmann-Liste bleiben in der Datenbank. Gezählt wird nur noch per Inventur an den eigenen Lagern.

**Lieferanten und Bestellvorschlag** (vorgezogen am 14.12.2026, Entscheidung Klaus). Widmann ist kein Lager, sondern ein Lieferant wie Tyczka. Lieferanten kommen aus Lexware (Kontakte mit Rolle Lieferant, nur gelesen) in die Tabelle `lieferant`; je Artikel ein Hauptlieferant (`gas_artikel.lieferant_id`, auch in der Mehrfachbearbeitung). Seite `/wawi/bestellvorschlag`: je Lieferant Bestand **aller eigenen Lager zusammen** (nur gezählte Orte) gegen die Summe der Mindestbestände, Vorschlag = auffüllen bis Mindest, Menge je Zeile änderbar (Palette), Text kopieren oder drucken, nichts wird verschickt. Lagerorte ohne Buchungen, Inventuren und Reservierungen lassen sich löschen; ihre Mindestbestände ziehen auf ein gewähltes Lager um. Die Lagerorte „Tyczka“ und „Rimsting Drachengas“ (Art Lieferant) bleiben als Ladebasen für Tablet und Touren. Regeln: `src/utils/wawiEinkaufRegeln.js`.

**Einkauf** (PR 12). Tabelle unter Mindest- oder Meldebestand: Artikel, Lagerort, verfügbar, Mindest, Abgang je Woche (Schnitt der letzten 8 Wochen aus dem Journal), reicht bis, im Zulauf, Vorschlag (bestellen, umlagern, gedeckt). Daneben der Vorschlag je Lieferant. Darunter offene Bestellungen mit „Wareneingang buchen“. Das Portal verschickt keine Bestellung.

**Einstellungen.** Reiter Schalter, Lagerorte, Schwellen (Vorgabe je Artikelgruppe, Einzelwert am Artikel), ab PR 9 Artikeltypen und Felder.

---

## 8 Reihenfolge: ein PR je Schritt

Branch je PR von aktuellem `main`: `feat/682-<nr>-<kurz>`. Commit-Nachrichten deutsch. Jeder PR ist für sich lauffähig und ändert mit ausgeschalteten Schaltern nichts am Verhalten des Portals.

### Stufe A: Lager für den Gashandel

| PR | Inhalt | Fertig, wenn |
|---|---|---|
| **0** | `scripts/wawi-schutz.sh`, diese Datei ins Repo, Abschnitt 4 geprüft und Abweichungen hier nachgetragen | Skript läuft, schlägt bei einer Probe-Änderung an `shopClient.js` an |
| **1** | Migration `wawi_einstellung`, `lager_ort`, `lager_bewegung`. Rechte `lager.*`. Spalte `bestand_fuehren` und Funktion `fuehrtBestand()`, im Artikeldetail umstellbar. Dienst `wawiLager` (buchen, Bestand, Journal). Routen `/api/wawi/…`. Seiten Bestände und Buchungen mit Buchen von Hand und Anfangsinventur. Einstellungen: Schalter und Lagerorte. Menü hinter `aktiv` | Wareneingang, Umlagerung, Inventur von Hand ergeben den erwarteten Bestand; Journal zeigt jede Zeile; Schalter aus = Portal wie vorher |
| **2** | Abgleichlauf Belege (LS, BV, Korrektur, Storno), Zähler „beim Kunden“ | Tests für alle Fälle aus 6.3; Lauf zweimal hintereinander bucht beim zweiten Mal nichts; Fahrer-Code unverändert |
| **3** | Abgleichlauf Touren (Ladung, Zuladung, Rückladung nach Büro-Check), Fahrzeuge als Lagerorte | Summe Fahrzeug nach Büro-Check ist null; Ergebnis stimmt mit `rechneBestand()` überein |
| **4** | Reservierungen (Shop, Tour, von Hand; Lieferrhythmus nur wenn sicher), Seite Reservierungen, Spalte „reserviert“ | keine Bestellung wird verändert; Tour ersetzt Shop-Reservierung; höchstens ein GET je 5 Minuten |
| **5** | Schwellen, Warnungen, Mitteilung, Übersicht mit „Zu erledigen“ inklusive Pflegeliste (Leergewicht, Bild, Lagerort) | eine Unterschreitung = eine Mitteilung; Leergewicht lässt sich aus der Liste heraus nachtragen |
| **6** | Eigenverbrauch desktop und mobil, Schwund | Entnahme am Handy in drei Schritten; Einstand an der Buchung, wenn ein Einkaufspreis bekannt ist |
| **7** | Inventur für jeden Lagerort (desktop und mobil). Widmann: Artikel und Mindestbestände übernehmen; die alte Seite bleibt, bis ihre Funktionsliste abgehakt ist | Funktionsliste der Widmann-Seite im PR, jede Zeile geprüft; erst dann Umleitung |
| **8** | Artikelbilder, Ansicht „Bilder“, `artikel_ek_preis`, Reiter Bestand und Bewegungen im Artikeldetail, Flaschenkonto je Kunde in der Kundenansicht (#517; `Customers.jsx` hat heute keine Reiter, Platz dort passend wählen) | Flaschenkonto zeigt Veränderung seit `buchen_ab` und einen von Hand gesetzten Anfangsstand |

Nach Stufe A ist die Warenwirtschaft für den Gashandel benutzbar. **Hier anhalten und mit Klaus sprechen**, bevor Stufe B beginnt.

### Stufe B: Artikel für alle Bereiche

PR 9 Teil a und b: Ergebnis in `docs/warenwirtschaft/PR9-VORPRUEFUNG.md` (14.12.2026), Rückfragen an Klaus stehen dort.

| PR | Inhalt | Fertig, wenn |
|---|---|---|
| **9** | **Vorab-Prüfung, noch kein Verhalten ändern:** (a) jede Stelle auflisten, die `gas_artikel` liest (Stand heute 25 Dateien unter `src/`), und je Stelle festhalten, was passiert, wenn dort ein Zelt- oder Metallartikel auftaucht (Fahrer-App, Lager-Tablet, Ladeliste, SER-Export, Preis-Tool, Artikel-Import). (b) Die Lexware-Artikel der Präfixe `RZ`, `RT`, `RM` ansehen, nur lesend über `ladeAlleLexware()` und `scripts/lexware-artikel-analyse.js`, und vorschlagen, welcher Typ zu welchen Artikeln passt. Vorgesehen sind `K` Zelt (ein Artikel, kein Bestand) und `M` Mietartikel (Einzelware); für Maschinenbau erst ansehen, was in Lexware steht, dann vorschlagen. Beides als Tabelle in den PR. Danach, **nur mit Klaus' Ja:** Spalte `sichtbar_fahrer_app` (additiv, leer = wie bisher) und die eine Bedingung in `artikel()` in `fahrerTouren.js`, mit Tests, dass sich für bestehende Artikel nichts ändert. Neue Typen, Schalter `nicht_gas_artikel` | beide Tabellen liegen vor; mit Schalter aus kommt kein Artikel der neuen Typen in den Stamm; neue Typen erreichen nie App, SER oder Preis-Tool (Tests) |
| **10** | Lexware-Artikel der anderen Bereiche in den Stamm übernehmen, nach dem Muster von `stammNeuAusLexware.js`: Vorschau, dann übernehmen, geschrieben wird nur in die Portal-Datenbank. Übernommene Artikel sind für die Fahrer-App unsichtbar. **Entscheidungsabfrage „Bestand führen?“:** Sammelliste der übernommenen Artikel mit Vorschlag (Zelte nein, Einzelware ja), die jemand bestätigt oder ändert. Felder je Artikeltyp (Stammdaten, Bestand, Gefahrgut, Gebinde, Maße und Planung, Bilder), eigene Zusatzfelder. Abhängigkeiten zwischen Stamm-Artikeln (`artikel_stueckliste`) mit reiner Funktion für die Regeln. Verknüpfung Artikel zu `zelt_objekte`. Es entsteht kein Artikel, den es in Lexware nicht gibt | kein Artikel ohne Lexware-Gegenstück; ein Artikel ohne Entscheidung hat keinen Bestand und keine Warnung; Test der Regeln: „2 je Rahmen“ bei 2 Feldern (3 Rahmen) ergibt 6, „1 je Feld“ ergibt 2 |

### Stufe C: Vermietung und Einkauf

| PR | Inhalt | Fertig, wenn |
|---|---|---|
| **11** | Belegung im Zeitraum aus Rentman (#476), über den Dienst aus Abschnitt 6.7: verplant aus `/projectequipment`, nur Zeilen der Art `item`, höchste gleichzeitige Belegung. **Kein Bestand aus Rentman** (dort steht alles auf 100): Die Seite zeigt „belegt“, nicht „frei“. „Frei“ und eine Warnung bei Überbuchung gibt es erst für Material mit gezähltem Bestand im Portal (nach der Zählung im März 2027 und der Zuordnung aus PR 13). **Belegt zählt nur, was in Rentman den Status „Bestätigt“ (3), „Gepackt“ (4) oder „Am Veranstaltungsort“ (5) hat** (Entscheidung Klaus 11.12.2026). „Retour“ (6) heißt: wieder frei. Option, Anfrage, Konzept, alle übrigen Status und Optionszeilen (`is_option`) belegen nichts. Das ist enger als `FESTE_STATUS` in `rentman.js`; dafür eine eigene Liste anlegen, die vorhandene nicht ändern (Dashboard und Kalender hängen daran). Gezeigt wird alles Mietmaterial aus allen Rentman-Ordnern, mit dem Ordner als Filter. Seite Vermietung. Rücknahme-Protokoll im Portal. Nur lesen | Belegung an drei Projekten von Hand gegen Rentman geprüft; Rentman-Abrufe laufen über den vorhandenen Cache; außerhalb von `wawiBelegung.js` kein Aufruf von `rentman.js` im Warenwirtschafts-Code; nirgends eine Bestandszahl aus Rentman |
| **12** | Einkauf: Vorschlag, Lieferant je Artikel, offene Bestellungen, Wareneingang gegen Bestellung | Vorschlag nachvollziehbar aus Journal und Schwellen; nichts wird verschickt |
| **13** | **Erst nach Klaus' Ja:** Zuordnung der Stamm-Artikel (aus Lexware) zum Material in Rentman. Heute gibt es keine. Ein Zelt-Artikel wird einem Rentman-Set zugeordnet, Einzelware einem Rentman-Material. Vorschläge über Code und Name, bestätigt wird von Hand, gespeichert in `artikel_verknuepfung`. Mit der Zuordnung zeigt der Artikel seine Belegung aus Rentman, bei gezähltem Bestand im Portal auch „frei“, und ein Zelt den Inhalt seines Sets als Stückliste (nur gelesen; vorher in der Rentman-Doku nachsehen, über welchen Endpunkt Set-Inhalte kommen). Rentman-Material ohne Lexware-Artikel bleibt außen vor. Nichts geht nach Rentman oder Lexware | jede Zuordnung von einem Menschen bestätigt; Mehrdeutiges wird gemeldet, nicht geraten |

Wird ein PR groß, teilen. Jeder Teil bleibt für sich lauffähig.

---

## 9 Regeln für jeden PR

- **Vorher lesen:** die betroffenen Dateien und ihre Tests. Vorhandenes wiederverwenden statt neu schreiben.
- **Prüfen:** `scripts/wawi-schutz.sh`, `node --check` auf geänderte Backend-Dateien, `npm test`, `cd client && npm run build`, bei mobilen Änderungen `cd client-mobile && npm run build`.
- **Tests:** für jede Rechenregel eine reine Funktion mit Tests unter `test/`, ohne echte Datenbank, ohne Netz.
- **Migration:** eine neue Datei `migration_wawi_<thema>_682.sql` je PR, idempotent, mit Kommentar oben, was sie tut und dass sie nichts ändert oder löscht.
- **Version:** Minor-Bump in der Haupt-`package.json` je PR.
- **Sprache der Oberfläche:** deutsch, kurze Sätze, keine Fachwörter aus dem Code.
- **Keine echten Daten** im Repo: keine Kunden, keine Zugangsdaten. Das Repo ist öffentlich lesbar.
- **PR-Text enthält:** was sich für Benutzer ändert, welche Schalter, Ergebnis des Schutz-Skripts, was bewusst nicht gemacht wurde, offene Fragen.
- **Nicht raten.** Wenn eine Antwort der Shop-API, von Rentman oder Lexware anders aussieht als hier angenommen: am echten Aufruf oder an der Doku nachsehen, sonst anhalten und fragen.

## 10 Anhalten und Klaus fragen

1. Vor jeder Ausnahme vom Schutz-Skript.
2. Vor PR 9 Teil zwei (Änderung an `artikel()` für die Fahrer-App).
3. Vor Stufe B und vor PR 13.
4. Wenn der Lieferrhythmus keinen sicheren nächsten Termin liefert.
5. Wenn etwas nur mit einem Eingriff in den Shop, in SER oder in Schreibwege nach Lexware ginge.
6. Vor PR 10: Typ-Vorschlag für die Lexware-Artikel `RZ`, `RT`, `RM` aus PR 9 bestätigen lassen.

## 11 Einführen im Betrieb (macht Klaus, steht hier zur Orientierung)

1. PR 1 einspielen, `aktiv` setzen, Lagerorte und Fahrzeuge prüfen.
2. Anfangsinventur je Lagerort buchen.
3. `buchen_ab` auf den Zeitpunkt der Inventur setzen, `buchen_auto` einschalten. Eine Woche Journal gegen die Wirklichkeit vergleichen.
4. Erst dann `reservieren_auto`, danach `warnen`.
5. Verleih: Die Zählung nach dem Umzug (geplant März 2027) ist die Anfangsinventur für Einzelware im Verleih. Vorher braucht es die übernommenen Artikel aus PR 10 und einen Lagerort am neuen Standort. Bis dahin zeigt die Vermietung nur „belegt“.
6. Bei jedem Zweifel: `WAWI_AUS=1` in die `.env`, `pm2 restart randlweb-portal --update-env`. Shop, Fahrer-App und der Rest des Portals laufen davon unberührt weiter.
