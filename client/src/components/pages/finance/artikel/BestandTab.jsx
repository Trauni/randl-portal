import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from '../../../ui';
import { wawi, zahl, datum, datumZeit, ORT_ART, QUELLE } from '../../wawi/wawiApi';

/** #682 PR 8: Bestand eines Artikels je Lagerort, mit Schwellen und „Reserviert für“. */
export default function BestandTab({ nr }) {
  const [d, setD] = useState(null);
  const [fehler, setFehler] = useState('');
  useEffect(() => { wawi(`/artikel/${encodeURIComponent(nr)}/bestand`).then(setD).catch((e) => setFehler(e.message)); }, [nr]);
  if (fehler) return <div className="alert alert-error" style={{ marginTop: 12 }}>✗ {fehler}</div>;
  if (!d) return <p style={{ color: 'var(--text3)' }}>Lade …</p>;
  const typ = d.artikel.typ;
  const spalten = typ === 'F' ? ['voll', 'leer', ...(d.zeilen.some((z) => z.defekt) ? ['defekt'] : [])] : typ === 'P' ? ['leer'] : ['stueck'];
  const NAME = { voll: 'voll', leer: 'Leergut', stueck: 'Stück', defekt: 'defekt' };
  return (
    <div>
      <p className="ui-table-sub" style={{ margin: '12px 0' }}>
        Summe der Buchungen je Lagerort. Verfügbar = Bestand minus offene Reservierungen. Zähler (beim Kunden, beim Füllen) haben keinen verfügbaren Bestand.
        {' '}<Link to={`/wawi/buchungen?artikel=${encodeURIComponent(nr)}`}>Alle Buchungen</Link>
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table className="ui-table">
          <thead><tr><th>Lagerort</th>{spalten.map((s) => <th key={s} className="r">{NAME[s]}</th>)}<th className="r">reserviert</th><th className="r">verfügbar</th><th className="r">Mindest / Vorwarnung</th><th>Letzte Buchung</th></tr></thead>
          <tbody>
            {d.zeilen.map((z) => {
              const knapp = z.mindest != null && z.verfuegbar != null && z.verfuegbar < z.mindest;
              return (
                <tr key={z.ort.id}>
                  <td><Link to={`/wawi/bestaende?ort=${z.ort.id}`}>{z.ort.name}</Link> <span className="ui-table-sub">{ORT_ART[z.ort.art]}</span>{!z.ort.aktiv && <> <Tag tone="mute">inaktiv</Tag></>}</td>
                  {spalten.map((s) => <td key={s} className="r">{zahl(z[s])}</td>)}
                  <td className="r">{z.reserviert ? zahl(z.reserviert) : '–'}</td>
                  <td className="r" style={knapp ? { color: 'var(--red)', fontWeight: 700 } : undefined}>{z.verfuegbar == null ? '–' : zahl(z.verfuegbar)}</td>
                  <td className="r ui-table-sub">{z.mindest == null && z.melde == null ? '–' : `${z.mindest ?? '–'} / ${z.melde ?? '–'}`}</td>
                  <td className="ui-table-sub">{datumZeit(z.letzte)}</td>
                </tr>
              );
            })}
            {!d.zeilen.length && <tr><td colSpan={spalten.length + 5} style={{ color: 'var(--text3)', textAlign: 'center', padding: 20 }}>Noch nichts gebucht.</td></tr>}
          </tbody>
        </table>
      </div>

      <h3 className="ui-panel-title" style={{ margin: '22px 0 8px' }}>Reserviert für</h3>
      <div style={{ overflowX: 'auto' }}>
        <table className="ui-table">
          <thead><tr><th>Fällig</th><th>Für</th><th>Lagerort</th><th className="r">Menge</th><th>Quelle</th></tr></thead>
          <tbody>
            {d.reserviertFuer.map((r) => (
              <tr key={r.id}>
                <td>{datum(r.faellig_am)}</td>
                <td>{r.kunde_name || r.notiz || '–'}{r.kunde_nr && <span className="ui-table-sub"> · {r.kunde_nr}</span>}</td>
                <td>{r.ort_name || '–'}</td>
                <td className="r">{zahl(r.menge)}</td>
                <td className="ui-table-sub">{({ shop: 'Shop', tour: 'Tour', ...QUELLE })[r.quelle] || r.quelle}{r.quelle_ref && ` ${r.quelle_ref}`}</td>
              </tr>
            ))}
            {!d.reserviertFuer.length && <tr><td colSpan={5} style={{ color: 'var(--text3)', textAlign: 'center', padding: 20 }}>Nichts reserviert.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
