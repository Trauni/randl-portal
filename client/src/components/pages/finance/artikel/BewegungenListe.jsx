import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { wawi, datumZeit, mitVorzeichen, ART, ZUSTAND, QUELLE } from '../../wawi/wawiApi';

/** #682 PR 8: die letzten Lagerbewegungen eines Artikels, im Reiter „Verlauf“ unter den Stammdaten-Änderungen. */
export default function BewegungenListe({ nr }) {
  const [zeilen, setZeilen] = useState(null);
  const [mehr, setMehr] = useState(false);
  const [fehler, setFehler] = useState('');
  useEffect(() => {
    wawi(`/journal?artikel=${encodeURIComponent(nr)}&limit=50`).then((d) => { setZeilen(d.zeilen); setMehr(d.mehr); }).catch((e) => setFehler(e.message));
  }, [nr]);
  return (
    <div style={{ marginTop: 24 }}>
      <h3 className="ui-panel-title" style={{ margin: '0 0 8px' }}>Bewegungen im Lager</h3>
      {fehler && <div className="alert alert-error">✗ {fehler}</div>}
      <div style={{ overflowX: 'auto' }}>
        <table className="ui-table">
          <thead><tr><th>Wirksam</th><th>Art</th><th>Lagerort</th><th>Zustand</th><th className="r">Menge</th><th>Quelle</th><th>Von</th></tr></thead>
          <tbody>
            {(zeilen || []).map((z) => (
              <tr key={z.id}>
                <td>{datumZeit(z.wirksam_am)}</td>
                <td>{ART[z.art] || z.art}</td>
                <td>{z.lager_ort_name}{z.kunde_nr && <span className="ui-table-sub"> · Kd. {z.kunde_nr}</span>}</td>
                <td>{ZUSTAND[z.zustand] || z.zustand}</td>
                <td className="r" style={{ color: z.menge < 0 ? 'var(--red)' : 'var(--green)' }}>{mitVorzeichen(z.menge)}</td>
                <td className="ui-table-sub">{QUELLE[z.quelle] || z.quelle}{z.quelle_ref && ` ${z.quelle_ref}`}</td>
                <td className="ui-table-sub">{z.von_name || '–'}</td>
              </tr>
            ))}
            {zeilen && !zeilen.length && <tr><td colSpan={7} style={{ color: 'var(--text3)', textAlign: 'center', padding: 20 }}>Noch keine Bewegung.</td></tr>}
            {!zeilen && !fehler && <tr><td colSpan={7} style={{ color: 'var(--text3)', textAlign: 'center', padding: 20 }}>Lade…</td></tr>}
          </tbody>
        </table>
      </div>
      {mehr && <p className="ui-table-sub" style={{ marginTop: 8 }}>Die letzten 50. <Link to={`/wawi/buchungen?artikel=${encodeURIComponent(nr)}`}>Alle in den Buchungen</Link></p>}
    </div>
  );
}
