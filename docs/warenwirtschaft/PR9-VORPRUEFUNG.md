# Warenwirtschaft #682, PR 9: Vorab-Prüfung für Zelt-, Technik- und Metallartikel

Stand 14.12.2026. Mit diesem PR ändert sich am Verhalten nichts. Hier steht, was passieren würde, wenn Artikel aus Zeltverleih (`RZ`), Technik und Event (`RT`) oder Maschinenbau (`RM`) im Artikelstamm (`gas_artikel`) landen. Dazu kommt ein Vorschlag, welchen Typ diese Artikel bekommen.

Grundlage:
- der Code auf `main` (v1.79.3)
- `node scripts/lexware-artikel-analyse.js --details` vom 14.12.2026 (nur lesend): 178 Lexware-Artikel, davon 77 mit `RZ`/`RT`/`RM`, keiner davon im Stamm

## Teil a: Wer liest `gas_artikel`, und was passiert mit einem Zelt- oder Metallartikel?

Annahme: Der Artikel kommt mit einem neuen Typ in den Stamm, `K` (Zelt), `M` (Mietartikel) oder `D` (Dienstleistung). Er ist `aktiv = 1`, hat `shop_sichtbar = 0`, eine Lexware-ID und keine Gas-Felder.

### Kritisch: muss vor PR 10 abgesichert sein

| Stelle | Datei | Was heute passiert | Folge |
|---|---|---|---|
| Fahrer-App und Lager-Tablet: Artikelliste | `fahrerTouren.js` `artikel()`, `routes/api/fahrer/touren.js` (`artikelFelder`, `artikelStand`) | liest **alle aktiven** Artikel, ohne Filter nach Typ | Der Artikel erscheint in der App-Auswahl unter „Sonstiges“, weil `TYP_NAME` den Typ nicht kennt. Der Fahrer könnte ein Zelt auf einen Gas-Lieferschein setzen. Außerdem ändert sich der Artikelstand, und alle Geräte laden die Liste neu. **Das ist die eine geplante Bedingung in `artikel()`, die Klaus' Ja braucht.** |
| Lieferschein nach Lexware | `fahrerLieferschein.js` | bucht jede Position mit `lexware_id` | Steht der Artikel in der App zur Wahl, geht er auch auf einen echten Lieferschein. Wird mit dem Filter oben mit abgedeckt. |
| Stamm aus Lexware (Abgleich) | `stammAusLexware.js` | nur die Präfixe `RG`, `NRG`, `PFAND`, `NUTZUNG`, `GZ` | Nichts, `RZ`/`RT`/`RM` werden übersprungen. In PR 10 muss diese Liste am Schalter `nicht_gas_artikel` hängen. |
| Neu aus Lexware | `stammNeuAusLexware.js` `typVon()`, nur über `scripts/stamm-neu-aus-lexware.js` (Standard `--praefix GZ`) | liefert für `RZ`/`RT`/`RM` den Typ `null` | Ruft jemand das Skript mit `--praefix RZ` auf, landen die Artikel heute **ohne Typ** im Stamm. Die Spalte erlaubt NULL, das Formular verlangt danach aber einen Typ aus F/P/S/V/Z/D. Mit `aktiv = 1` stünden sie sofort in der App (siehe erste Zeile). Bis PR 10 das Skript nicht mit `RZ`/`RT`/`RM` aufrufen. PR 10 erweitert `typVon` um die Tabelle aus Teil b und lässt die Präfixe nur bei eingeschaltetem Schalter zu. |
| Artikel in Lexware anlegen | `lexwareArtikelAnlegen.js` `PRAEFIX_NACH_TYP` | kennt nur F/P/S/Z/D | Für `K`/`M` gäbe es keinen Präfix. PR 10 ordnet zu: `K`/`M` je Sparte → `RZ`/`RT`. |
| Nummer ohne Präfix | `artikelListe.js` `stammNr`, `lexwareAlle.js` | entfernt nur Gas-Präfixe | `RZ-13003` würde nicht zu `13003` gekürzt, und die Artikelliste fände den Lexware-Artikel nicht. PR 10 muss beide Ausdrücke erweitern. Nummernkollision geprüft: keine (die Analyse meldet 0 doppelte Nummern ohne Präfix). Kurze Nummern wie `RM-1` … `RM-9` ergeben aber `1` … `9`. |

### Unkritisch: filtert schon nach Typ oder Präfix

| Stelle | Datei | Warum sicher |
|---|---|---|
| Preis-Tool (Preise nach Lexware) | `routes/api/finance/price-tool.js`, `utils/gasContent.js` | arbeitet nur mit `RG-`/`NRG-` (`PRICE_TOOL_PREFIX_RE`) |
| Preise aus Lexware | `preiseAusLexware.js`, `routes/api/finance/artikelliste.js` (Vorschau) | gleicht über die Nummer ab; ohne passenden Präfix wird nichts gefunden (siehe `stammNr` oben) |
| Preis eines Artikels setzen | `gasArtikelPreis.js` | wird nur vom Preis-Tool (RG/NRG) aufgerufen |
| Shop | `routes/internal/artikel.js`, `shopSichtbar.js` | Der Shop liest nur `shop_sichtbar`. Neue Nicht-Gas-Artikel kommen mit `0` (nicht sichtbar). Der Shop selbst bleibt unverändert, das Portal liest nur. |
| Shop-Inhalte | `routes/api/finance/article-content.js`, `gasArticles.js` | nur Shop-Texte und Füllmenge, nur für Artikel mit Füllmenge |
| SER | `utils/serProductCsv.js`, `ser_product_master` | Das Portal schreibt nichts nach SER. Es liest nur die SER-Produktliste. Ein Zeltartikel hat dort keinen Eintrag, die Artikelliste zeigt „nicht in SER“. |
| Lücken-Prüfung (UN-Nr., Gewicht, Pfand) | `artikelListe.js` `luecken` | nur Typ `F` |
| Gas-Stammdaten für die Preisberechnung | `gasStamm.js` | liest alle Zeilen, rechnet aber über Gasart und kg; ohne diese Werte bleibt der Artikel außen vor |
| Leergewicht, Leergut | `leergewicht.js`, `leergewichtUmzug.js`, `wawiWarnung.js` (Leergewicht fehlt) | nur Typ `P`/`S` |
| Warenwirtschaft: Bestand, Buchung, Reservierung, Warnung, Bestellvorschlag | `wawiRegeln.js` `fuehrtBestand`, `wawiLager.js`, `wawiAbgleichRegeln.js`, `wawiReservierung.js`, `wawiWarnung.js`, `wawiEinkauf.js`/`wawiEinkaufRegeln.js` | `fuehrtBestand` gilt nur für Typen aus `bestand_typen` (Standard F, P, S, Z). `K`/`M`/`D` führen keinen Bestand, ohne Buchung, Schwelle oder Warnung. Für Mietartikel ist das so gewollt („Mietartikel haben keine Schwelle“). |
| Pflege-Hinweise „ohne Bild“, „ohne Lagerort“ | `wawiWarnung.js` | nur Artikel mit `fuehrtBestand` |
| Bilder | `wawiArtikelBild.js`, `wawiBildUebernahme.js` | gehen für jeden Stammartikel; Übernahme aus dem Shop nur bei Treffer im Shop |
| Artikelstamm-Seite, Bearbeiten, Löschen, Import aus Datei | `artikelstamm.js`, `artikelstammImport.js`, `artikelstammAendern.js`, `artikelDateiAbgleich.js`, `artikelInaktiv.js` | Die Typ-Liste `TYPEN` lehnt unbekannte Typen ab. PR 10 nimmt `K`/`M` dort auf. Die Pfand-Prüfungen greifen nur für Typ `P`. |
| Lexware-Anlage (Vorschau) | `lexwareAnlage.js` | siehe `PRAEFIX_NACH_TYP` oben |
| Analyse-Skript | `lexwareArtikelAnalyse.js` | liest nur |

Fahrer-Code, der nur Zeilen bekommt, die `artikel()` oder `fahrerBelege.js`/`fahrerTourPlanung.js` (über die Nummer aus der Tour) schon geladen haben: `fahrerBestand.js`, `fahrerLadeliste.js`, `fahrerTourDruck.js`. Diese Stellen sehen einen neuen Artikel nur, wenn er in einer Tour steht. Mit dem Filter in `artikel()` kann er dort nicht hinkommen. Eine Ausnahme ist eine Tour aus Lexware mit einer `RZ`-Position: `fahrerTourPlanung.js` meldet die dann als „nicht im Stamm“, so wie heute auch.

**Ergebnis a:** Absichern muss man genau eine Stelle, die App-Liste in `artikel()`. Die Übernahme aus Lexware (Präfixe, `typVon`, `stammNr`, `PRAEFIX_NACH_TYP`, `TYPEN`) muss PR 10 erweitern, hinter dem Schalter `nicht_gas_artikel`. Shop, SER, Preis-Tool und Lager-Bestand sind schon abgesichert.

## Teil b: Typ-Vorschlag für die Lexware-Artikel `RZ`, `RT`, `RM`

Typen: `K` Zelt (ein Artikel, kein Bestand), `M` Mietartikel (Einzelware, ab der Zählung im März 2027 mit Bestand), `D` Dienstleistung/Pauschale (nie Bestand), `Z` Zubehör/Verkauf (mit Bestand).

### Zeltverleih `RZ` (45)

| Nummern | Artikel | Einheit | Vorschlag |
|---|---|---|---|
| 11001–11006, 11010 | Galazelt, Weinzelt, Faltzelte, Pagoden, Überdachung | qm / Stück | **K** |
| 11020, 11021, 12003 | Holz-Systemboden, Bierzeltboden, Teppichboden | qm | **K**, Fläche, kein Stückbestand. Rückfrage 1 |
| 11030, 11031, 11040–11042 | Laufsteg, Rampe, Bühnen, Bühnentreppe | Meter / Stück | **M** |
| 12001, 12002, 12004–12009 | Dekohimmel, Dekofahnen, Hussen, Polster | Stück | **M** |
| 12010 | Dekorationspaket | Pauschal | **D** |
| 13001–13013 | Bar, Hocker, Bänke, Tische, Garnituren, Polsterstuhl | Stück | **M** |
| 14001, 14002, 14006 | Meister-, Monteurstunde, Montageteam | Stunde | **D** |
| 14007–14011 | Lichtsäulen, Pflanzen, Raumtrenner, Tischdecken, Traubogen | Stück | **M** |

### Technik und Event `RT` (17)

| Nummern | Artikel | Einheit | Vorschlag |
|---|---|---|---|
| 15001–15004 | Kronleuchter, Beleuchtung, Lichterkette, LED-Strahler | Stück | **M** |
| 15005 | Fotobox Basis Paket | Stück | **M** |
| 15006–15008 | Fotobox Silber/Gold/Premium Upgrade | Stück | **D**, Aufpreis ohne eigenes Gerät. Rückfrage 2 |
| 17001 | Toilettenwagen | Stück | **M** |
| 18001–18004 | Gasheizgebläse, Dieselheizung, Heizpilze | Stück | **M** |
| 18102, 18103 | Gasfüllung 11 kg für Zeltbetrieb, Gasfüllung siehe Bemerkung | Stück | **D**. Rückfrage 3 |
| 18104 | Arbeitseinheit | Stunde | **D** |
| 18106 | Diesel / Heizöl | Liter | **D**. Rückfrage 4 |

### Maschinenbau `RM` (15)

In Lexware stehen für Maschinenbau nur Leistungs- und Abrechnungspositionen: Fräs- und Drehteil, Material, Oberfläche, Stunden, Transport, Anhänger, Radlader, Lagerhalle. Lagerware oder Mietmaterial im Sinn der Warenwirtschaft ist nicht dabei.

| Nummern | Artikel | Einheit | Vorschlag |
|---|---|---|---|
| 1, 4, 6, 11 | Frästeil, Material, Oberfläche, Drehteil | Stück | **D** |
| 2, 3, 5, 7, 8, 9, 33 | Versand, Programmierung, Vermessung, Montage, Schweißen, Schleifen, CAD | Stunde | **D** |
| 14003, 14004, 14005 | An-/Abtransport, Radlader inkl. Diesel, Anhänger | Stunde / Pauschal | **D** |
| 19000 | Lagerhalle | Stück | **D** |

Vorschlag: Maschinenbau vorerst **gar nicht** in den Stamm übernehmen. Der Schalter `nicht_gas_artikel` gilt dann nur für `RZ` und `RT`. Den Typ für Metall-Lagerware, also Rohmaterial und Normteile, legen wir erst fest, wenn es solche Artikel gibt.

### Nicht übernommen

- 3 Lexware-Artikel ohne Nummer. Die Übernahme braucht eine Nummer.
- `RG-T040` (CO² Steigrohr 20 kg) fehlt im Stamm. Das ist ein Gasartikel und gehört nicht zu diesem PR, er geht über „Neu aus Lexware“ mit dem Präfix RG.

### Rückfragen an Klaus (vor PR 10)

1. **Böden und Teppich:** als `K` (Fläche, kein Bestand) oder als `M` mit Bestand in qm, wenn ihr Bodenplatten zählen wollt?
2. **Fotobox-Upgrades:** reine Aufpreise (`D`) oder eigenes Zubehör, das man zählen will (`M`)?
3. **Gasfüllung für Zeltbetrieb (RT-18102/18103):** soll das wie eine Gas-Füllung (`F`) aus dem Gaslager abgebucht werden? Oder ist es nur eine Abrechnungsposition (`D`), und die Flasche wird über den Gashandel gebucht?
4. **Diesel / Heizöl:** Abrechnung (`D`) oder Lagerware mit Bestand (`Z`)?
5. **Maschinenbau:** einverstanden, `RM` vorerst draußen zu lassen?

## Teil 2 von PR 9 (nur mit Klaus' Ja, noch nicht gebaut)

- Spalte `sichtbar_fahrer_app` in `gas_artikel`, additiv. Leer heißt: wie bisher, nach Typ.
- Eine Bedingung in `artikel()` (`fahrerTouren.js`): nur Typen F, P, S, Z, D, V oder `sichtbar_fahrer_app = 1`. Der zweite Zweig (inaktive Artikel aus geladenen Touren) bleibt unverändert.
- Tests: Für alle bestehenden Artikel liefert `artikel()` dieselbe Liste und denselben Artikelstand.
- Neue Typen `K`/`M` in `TYPEN`, Schalter `nicht_gas_artikel` (gibt es schon, Standard aus). Mit dem Schalter aus kommt kein neuer Artikel in den Stamm.
