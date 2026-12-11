# Widmann-Seite → Inventur (#682, PR 7)

Funktionsliste der alten Seite „Bestände“ (Gashandel, `/finance/widmann-bestand`) und der Handy-Kachel „Widmann zählen“, je Zeile mit der Stelle in der Warenwirtschaft.
Regel aus #602 und HANDOFF 3.2 Punkt 11: Die alte Route leitet erst um, wenn jede Zeile im Betrieb abgehakt ist. Die Umleitung hängt am Schalter `widmann_neu` (Standard aus).

| # | Alte Seite | In der Warenwirtschaft | Im Code geprüft | Im Betrieb |
|---|---|---|---|---|
| 1 | Gas-Liste mit Mindestbestand anlegen und ändern | Einstellungen → Schwellen, Ort Widmann: Einzelwert je Stamm-Artikel; einmalig „Aus der Widmann-Liste übernehmen“ | ✓ Test Zuordnung und Übernahme | ☐ |
| 2 | Gas ausblenden und wiederherstellen | Schwelle leeren bzw. wieder setzen. Ein Artikel mit Bestand am Ort bleibt in der Zählvorlage | ✓ | ☐ |
| 3 | Reihenfolge der Gase (`sort_order`) | **anders:** Artikel mit Mindestbestand zuerst, dann nach Artikelnummer | – | ☐ passt so? |
| 4 | Lexware-Artikelnummer am Gas | ist der Stamm-Artikel selbst (Lexware-Nummer = Artikelnummer) | ✓ | ☐ |
| 5 | Am Handy zählen: gezählt je Gas | Kachel „Inventur“ (oder mit Schalter „Widmann zählen“), Ort Widmann | ✓ Build | ☐ |
| 6 | „Reserviert“ je Gas | „davon reserviert“ bei Außenlagern; wird als Reservierung von Hand geführt (fällig in 7 Tagen, ersetzt bei der nächsten Zählung, 0 hebt auf) | ✓ Test | ☐ |
| 7 | Nachliefern live beim Zählen | gleiche Rechnung `max(0, Mindest − (gezählt − reserviert))`, am Handy und am PC | ✓ Test gegen `widmannNachliefern.js` | ☐ |
| 8 | Notiz zur Zählung | Notiz an der Inventur | ✓ Test | ☐ |
| 9 | Ergebnis nach dem Speichern: Summe und Liste nachliefern | Ergebnis am Handy nach „Inventur buchen“ | ✓ Build | ☐ |
| 10 | Historie: Datum, wer, Positionen, Summe nachliefern | Warenwirtschaft → Inventur → Verlauf (auch unter Bestände „Letzte Inventuren“) | ✓ Test | ☐ |
| 11 | Detail einer Zählung | „Detail“ im Verlauf: Soll, gezählt, Differenz, reserviert, Mindest, nachliefern, Grund | ✓ Test | ☐ |
| 12 | Markdown zum Bestellen im Widmann-Portal | „Liste (.md)“ im Verlauf | ✓ Test | ☐ |
| 13 | Mindestbestand zum Zeitpunkt der Zählung bleibt in der Historie | `lager_inventur_zeile.mindest` | ✓ Test | ☐ |
| 14 | Alte Zählungen lesen | bleiben unter `/finance/widmann-bestand?alt=1`, Link „Alte Widmann-Zählungen“ im Verlauf | ✓ Build | ☐ |
| 15 | Zugriff: Bereich Gashandel | Zählen: `lager.inventur` (Backoffice, Gashandel, GF). **anders:** Verlauf lesen alle mit `artikel.lesen` | ✓ Test | ☐ passt so? |
| 16 | Leeres Feld zählt als 0 | **anders:** leeres Feld = nicht gezählt, 0 muss eingetippt werden (sonst würde eine vergessene Zeile auf 0 gebucht) | – | ☐ passt so? |
| 17 | — (neu) | Die Differenz zum gebuchten Bestand wird gebucht; Bestand, Warnung bei Minderbestand und Reservierungen rechnen damit weiter | ✓ Test | ☐ |
