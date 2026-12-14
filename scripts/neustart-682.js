/**
 * #682 Neustart der Testphase: Touren, Belege, Lagerbuchungen, Reservierungen und Inventuren leeren und einen
 * Stichtag setzen, ab dem Shop-Bestellungen für die Disposition zählen. Stammdaten und Einstellungen bleiben.
 *
 *   node scripts/neustart-682.js                                  Vorschau, schreibt nichts
 *   node scripts/neustart-682.js --ab=2026-12-15T00:00            Vorschau mit anderem Stichtag (deutsche Zeit)
 *   node scripts/neustart-682.js --ab=2026-12-15T00:00 --ausfuehren   löscht und setzt den Stichtag, eine Transaktion
 *
 * Ohne --ab gilt der nächste Tag 0:00 Uhr.
 *
 * Gelöscht (alle Zeilen):
 *   Fahrer:  fahrer_tour (mit Stopps, Positionen), fahrer_tour_protokoll, fahrer_beleg (LS und BV, mit Positionen und
 *            Korrekturen), fahrer_ereignis
 *   Lager:   lager_bewegung, lager_reservierung, lager_inventur (mit Zeilen), lager_abgleich, lager_warnung;
 *            lager_ort.gezaehlt_am/-_von werden geleert (Bestand steht danach überall auf 0)
 * Gesetzt:   fahrer_einstellung.bestellungen_ab und wawi_einstellung.buchen_ab auf den Stichtag
 * Bleibt:    Artikel, Ladebasen, Geräte, Tourvorlagen, Lagerorte, Schwellen, Schalter, Flaschenkonto-Startbestände,
 *            Sonder-PIN, Sammelmail. Zähler (AUTO_INCREMENT) laufen weiter, damit Tablets keine alten IDs wiedersehen.
 * Nicht berührt: Shop, SER, Lexware. Schon an Lexware übergebene Lieferschein-Entwürfe listet die Vorschau auf;
 * die müssen in Lexware von Hand weg.
 */
require('dotenv').config({ override: true });
const { getPool } = require('../src/db');
const { abMs, AB_FORMAT } = require('../src/services/fahrerPlanung');

const LOESCHEN = [   // Reihenfolge wegen Fremdschlüsseln
  'fahrer_beleg_korrektur', 'fahrer_beleg_position', 'fahrer_beleg',
  'fahrer_stopp_position', 'fahrer_stopp', 'fahrer_tour_protokoll', 'fahrer_tour', 'fahrer_ereignis',
  'lager_inventur_zeile', 'lager_inventur', 'lager_bewegung', 'lager_reservierung', 'lager_abgleich', 'lager_warnung',
];

const heuteBerlin = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
function morgen() {
  const d = new Date(`${heuteBerlin()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.toISOString().slice(0, 10)}T00:00`;
}

(async () => {
  const ausfuehren = process.argv.includes('--ausfuehren');
  const abArg = (process.argv.find((a) => a.startsWith('--ab=')) || '').slice(5) || morgen();
  if (!AB_FORMAT.test(abArg) || abMs(abArg) == null) {
    console.error(`--ab im Format JJJJ-MM-TTTHH:MM (deutsche Zeit), bekommen: ${abArg}`);
    process.exit(2);
  }
  const db = getPool();

  console.log(`Stichtag „Bestellungen ab“ und „Buchen ab“: ${abArg} (deutsche Zeit)\n`);
  console.log('Zeilen, die gelöscht werden:');
  for (const t of LOESCHEN) {
    const [[{ n }]] = await db.query(`SELECT COUNT(*) AS n FROM ${t}`);
    console.log(`  ${t.padEnd(24)} ${String(n).padStart(6)}`);
  }

  const [inv] = await db.query(
    `SELECT DATE(i.wirksam_am) AS tag, o.name AS ort, COUNT(*) AS n FROM lager_inventur i JOIN lager_ort o ON o.id = i.lager_ort_id
      GROUP BY DATE(i.wirksam_am), o.name ORDER BY tag, o.name`);
  if (inv.length) {
    console.log('\nInventuren:');
    for (const r of inv) console.log(`  ${String(r.tag instanceof Date ? r.tag.toISOString().slice(0, 10) : r.tag)}  ${r.ort} (${r.n})`);
  }
  const [unterwegs] = await db.query("SELECT id, datum, bezeichnung FROM fahrer_tour WHERE status IN ('freigegeben', 'unterwegs')");
  if (unterwegs.length) {
    console.log('\nACHTUNG, Touren freigegeben oder unterwegs (Tablets vorher synchronisieren, sonst laufen dort Belege ins Leere):');
    for (const t of unterwegs) console.log(`  #${t.id} ${t.bezeichnung}`);
  }
  const [lexware] = await db.query('SELECT ls_nummer, kunde_nr, lexware_id FROM fahrer_beleg WHERE lexware_id IS NOT NULL ORDER BY ls_nummer');
  if (lexware.length) {
    console.log('\nSchon an Lexware übergeben (Lieferschein-Entwürfe dort von Hand löschen):');
    for (const b of lexware) console.log(`  ${b.ls_nummer}  Kunde ${b.kunde_nr || '–'}  Lexware ${b.lexware_id}`);
  }
  const [[orte]] = await db.query('SELECT COUNT(*) AS n FROM lager_ort WHERE gezaehlt_am IS NOT NULL');
  console.log(`\nLagerorte mit Zählstand, der geleert wird: ${orte.n}`);

  if (!ausfuehren) {
    console.log('\nVorschau, nichts geändert. Ausführen mit --ausfuehren.');
    await db.end();
    return;
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const t of LOESCHEN) {
      const [r] = await conn.query(`DELETE FROM ${t}`);
      console.log(`  gelöscht ${t.padEnd(24)} ${String(r.affectedRows).padStart(6)}`);
    }
    await conn.query('UPDATE lager_ort SET gezaehlt_am = NULL, gezaehlt_von = NULL');
    await conn.query(
      `INSERT INTO fahrer_einstellung (schluessel, wert) VALUES ('bestellungen_ab', ?)
       ON DUPLICATE KEY UPDATE wert = VALUES(wert)`, [abArg]);
    await conn.query(
      `INSERT INTO wawi_einstellung (schluessel, wert, geaendert_von) VALUES ('buchen_ab', ?, 'Neustart #682')
       ON DUPLICATE KEY UPDATE wert = VALUES(wert), geaendert_von = VALUES(geaendert_von)`, [`${abArg.replace('T', ' ')}:00`]);
    await conn.commit();
    console.log(`\nFertig. Stichtag ${abArg} gesetzt. Bestand steht überall auf 0, als Nächstes die Anfangsinventur.`);
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('\nFehler, nichts geändert:', err.message);
    process.exitCode = 1;
  } finally {
    conn.release();
    await db.end();
  }
})();
