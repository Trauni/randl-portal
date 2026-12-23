import { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import BuchungFormular from './BuchungFormular';
import { wawi, useWawiStatus, mitVorzeichen, datumZeit, ZUSTAND, ART, QUELLE, BEREICHE, euro } from './wawiApi';

// #682 Warenwirtschaft, Buchungen: neue Buchung (mit Vorschau) und das Journal. Journalzeilen werden nie geändert;
// eine falsche Buchung hebt man mit einer Gegenbuchung auf.

const SEITE = 100;
const lab = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14, color: 'var(--text2)' };

export default function Buchungen() {
  const status = useWawiStatus();
  const [params] = useSearchParams();
  const [orte, setOrte] = useState(null);
  const [artikel, setArtikel] = useState(null);
  const [fehler, setFehler] = useState('');
  const [filter, setFilter] = useState(() => ({ von: '', bis: '', artikel: params.get('artikel') || '', ort: '', quelle: '', art: '', bereich: '' }));
  const [journal, setJournal] = useState(null);
  const [mehr, setMehr] = useState(false);

  const ladeStamm = useCallback(() => {
    Promise.all([wawi('/orte'), wawi('/artikel')])
      .then(([o, a]) => { setOrte(o.orte); setArtikel(a.artikel); })
      .catch((e) => setFehler(e.message));
  }, []);
  useEffect(() => { ladeStamm(); }, [ladeStamm]);

  const query = (f, offset) => new URLSearchParams(Object.entries({ ...f, ...(offset !== undefined ? { limit: SEITE, offset } : {}) }).filter(([, v]) => v !== '' && v !== undefined)).toString();
  const ladeJournal = useCallback(async (anhaengen = false) => {
    try {
      const offset = anhaengen ? (journal?.length || 0) : 0;
      const d = await wawi(`/journal?${query(filter, offset)}`);
      setJournal((alt) => (anhaengen ? [...(alt || []), ...d.zeilen] : d.zeilen));
      setMehr(d.mehr);
    } catch (e) { setFehler(e.message); }
  }, [filter, journal?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ladeJournal(false); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const setF = (f) => (e) => setFilter((x) => ({ ...x, [f]: e.target.value }));
  const filterAktiv = Object.values(filter).some(Boolean);
  const darfBuchen = status?.rechte?.buchen || status?.rechte?.inventur || status?.rechte?.entnahme;
  const einkauf = !!status?.rechte?.einkauf;

  return (
    <div style={{ maxWidth: 1400, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ marginRight: 'auto' }}>
          <h1 className="page-title">Buchungen</h1>
          <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Ware ein- und ausbuchen, umlagern, zählen. Jede Bewegung steht im Journal.</p>
        </div>
        <Link className="btn btn-secondary" to="/wawi/bestand">Zu den Beständen</Link>
      </div>

      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}

      {status && darfBuchen && orte && artikel && (
        <BuchungFormular rechte={status.rechte} orte={orte} artikel={artikel}
          startArt={params.get('art')} startOrt={params.get('ort') || ''}
          onGebucht={() => { ladeStamm(); ladeJournal(false); }} />
      )}
      {status && !darfBuchen && <div className="alert alert-info">Buchen dürfen Backoffice, Gashandel und Zeltverleih, Eigenverbrauch alle Mitarbeiter. Das Journal kann jeder lesen.</div>}

      <Panel title="Journal" actions={<a className="btn btn-secondary btn-sm" href={`/api/wawi/journal.csv?${query(filter)}`}>Als CSV</a>}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10, padding: '0 14px 12px', alignItems: 'end' }}>
          <label style={lab}>Von<input className="form-input" type="date" value={filter.von} onChange={setF('von')} /></label>
          <label style={lab}>Bis<input className="form-input" type="date" value={filter.bis} onChange={setF('bis')} /></label>
          <label style={lab}>Artikel<input className="form-input" list="wawi-artikel-filter" value={filter.artikel} onChange={setF('artikel')} placeholder="Nummer" /></label>
          <label style={lab}>Lagerort
            <select className="form-select" value={filter.ort} onChange={setF('ort')}>
              <option value="">alle</option>
              {(orte || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <label style={lab}>Art
            <select className="form-select" value={filter.art} onChange={setF('art')}>
              <option value="">alle</option>
              {['eingang', 'abgang', 'umlagerung', 'eigenverbrauch', 'inventur', 'schwund', 'tausch', 'korrektur'].map((a) => <option key={a} value={a}>{ART[a]}</option>)}
            </select>
          </label>
          <label style={lab}>Bereich
            <select className="form-select" value={filter.bereich} onChange={setF('bereich')}>
              <option value="">alle</option>
              {Object.entries(BEREICHE).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label style={lab}>Quelle
            <select className="form-select" value={filter.quelle} onChange={setF('quelle')}>
              <option value="">alle</option><option value="hand">von Hand</option><option value="auto">automatisch</option>
            </select>
          </label>
          {filterAktiv && <button type="button" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} onClick={() => setFilter({ von: '', bis: '', artikel: '', ort: '', quelle: '', art: '', bereich: '' })}>✕ Filter</button>}
        </div>
        <datalist id="wawi-artikel-filter">{(artikel || []).map((a) => <option key={a.artikel_nr} value={a.artikel_nr}>{a.bezeichnung}</option>)}</datalist>
        <div style={{ overflowX: 'auto' }}>
          <table className="ui-table">
            <thead><tr><th>Wann</th><th>Art</th><th>Artikel</th><th style={{ textAlign: 'right' }}>Menge</th><th>Lagerort</th><th>Auslöser</th>{einkauf && <th style={{ textAlign: 'right' }} title="Einkaufswert netto, nur bei Eigenverbrauch und Schwund">Einstand</th>}<th>Wer</th></tr></thead>
            <tbody>
              {!journal && <tr><td colSpan={einkauf ? 8 : 7} style={{ color: 'var(--text3)', padding: 20 }}>Lade …</td></tr>}
              {(journal || []).map((z) => (
                <tr key={z.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{datumZeit(z.wirksam_am)}{String(z.wirksam_am) !== String(z.gebucht_am) && <div className="ui-table-sub" title="Zeitpunkt der Buchung">gebucht {datumZeit(z.gebucht_am)}</div>}</td>
                  <td><Tag>{ART[z.art] || z.art}</Tag></td>
                  <td><b>{z.artikel_nr}</b><div className="ui-table-sub">{z.bezeichnung || '–'} · {ZUSTAND[z.zustand]}</div></td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: z.menge < 0 ? 'var(--err-fg)' : 'var(--ok-fg)' }}>{mitVorzeichen(z.menge)}</td>
                  <td>{z.lager_ort_name || z.lager_ort_id}</td>
                  <td className="ui-table-sub">{[QUELLE[z.quelle] || z.quelle, z.bereich && `für ${BEREICHE[z.bereich] || z.bereich}`, z.zweck, z.quelle_ref, z.kunde_nr && `Kunde ${z.kunde_nr}`, z.grund].filter(Boolean).join(' · ')}</td>
                  {einkauf && <td style={{ textAlign: 'right' }} className="ui-table-sub">{z.einstand_cent != null ? euro(z.einstand_cent) : ''}</td>}
                  <td className="ui-table-sub">{z.von_name || '–'}</td>
                </tr>
              ))}
              {journal && !journal.length && <tr><td colSpan={einkauf ? 8 : 7} style={{ textAlign: 'center', color: 'var(--text3)', padding: 24 }}>{filterAktiv ? 'Keine Buchung passt zum Filter.' : 'Noch keine Buchung.'}</td></tr>}
            </tbody>
          </table>
        </div>
        {mehr && <div style={{ padding: 12 }}><button type="button" className="btn btn-secondary btn-sm" onClick={() => ladeJournal(true)}>Weitere {SEITE} laden</button></div>}
        {journal && journal.length > 0 && <p className="ui-table-sub" style={{ margin: 0, padding: '0 14px 12px' }}>{journal.length} Zeilen{mehr ? ' (es gibt mehr)' : ''}. Eine falsche Buchung wird nicht gelöscht, sondern mit einer Gegenbuchung aufgehoben.</p>}
      </Panel>
    </div>
  );
}
