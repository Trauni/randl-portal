// IT → Cloudflare (#677 neuer Look): DNS-Einträge je Zone ansehen, ändern, anlegen, löschen und die TTL für alle setzen.
import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';
import { Meldung, Laedt, Chips } from '../content/bausteine';

const ALL_TYPES = ['A','AAAA','CNAME','MX','TXT','NS','SRV','CAA'];
const MONO = { fontFamily: "'DM Mono', ui-monospace, monospace", fontSize: 13.5 };

// Kurze Rückmeldung nach einer Aktion, verschwindet nach ein paar Sekunden.
function useToast() {
  const [toast, setToast] = useState(null);
  const show = (msg, ok = true) => {
    setToast({ ok, text: msg });
    setTimeout(() => setToast(null), ok ? 3200 : 8000);
  };
  return { toast, show };
}

const Feld = ({ label, children, breite }) => (
  <label style={{ display: 'grid', gap: 4, flex: breite ? `0 0 ${breite}px` : '1 1 180px', minWidth: 0 }}>
    <span className="form-label" style={{ margin: 0 }}>{label}</span>
    {children}
  </label>
);

export default function CloudflareDNS() {
  const [zones,       setZones]       = useState([]);
  const [activeZone,  setActiveZone]  = useState(null);
  const [records,     setRecords]     = useState([]);
  const [loading,     setLoading]     = useState(false);
  const [loadingZones,setLoadingZones]= useState(true);
  const [editId,      setEditId]      = useState(null);
  const [editData,    setEditData]    = useState({});
  const [showAdd,     setShowAdd]     = useState(false);
  const [newRec,      setNewRec]      = useState({ type:'A', name:'', content:'', ttl:'300' });
  const [bulkTtl,     setBulkTtl]     = useState('300');
  const [bulkMxTtl,   setBulkMxTtl]  = useState('60');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [filter,      setFilter]      = useState('');
  const { toast, show } = useToast();

  // Zonen laden
  useEffect(() => {
    fetch('/api/it/cloudflare/zones')
      .then(r => r.json())
      .then(d => {
        if (d.ok && d.zones?.length) {
          setZones(d.zones);
          setActiveZone(d.zones[0].id);
        }
        setLoadingZones(false);
      })
      .catch(() => setLoadingZones(false));
  }, []);

  // Records laden wenn Zone wechselt
  useEffect(() => {
    if (!activeZone) return;
    setLoading(true);
    setEditId(null);
    fetch(`/api/it/cloudflare/records?zone_id=${activeZone}`)
      .then(r => r.json())
      .then(d => { setRecords(d.records || []); setLoading(false); })
      .catch(() => setLoading(false));
  }, [activeZone]);

  const reload = () => {
    if (!activeZone) return;
    setLoading(true);
    fetch(`/api/it/cloudflare/records?zone_id=${activeZone}`)
      .then(r => r.json())
      .then(d => { setRecords(d.records || []); setLoading(false); });
  };

  // Record speichern
  const saveEdit = async () => {
    const r = await fetch(`/api/it/cloudflare/records/${editId}`, {
      method:'PATCH',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ ...editData, zone_id: activeZone })
    }).then(r => r.json());
    if (r.ok) { show('Gespeichert'); setEditId(null); reload(); }
    else show(r.errors?.[0]?.message || r.error || 'Fehler', false);
  };

  // Record löschen
  const deleteRec = async (id) => {
    const rec = records.find(x => x.id === id);
    if (!window.confirm(`DNS-Eintrag ${rec ? `${rec.type} ${rec.name}` : ''} wirklich löschen?`)) return;
    const r = await fetch(`/api/it/cloudflare/records/${id}`, {
      method:'DELETE',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ zone_id: activeZone })
    }).then(r => r.json());
    if (r.ok) { show('Gelöscht'); reload(); }
    else show('Fehler beim Löschen', false);
  };

  // Record hinzufügen
  const addRec = async () => {
    const r = await fetch('/api/it/cloudflare/records', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ ...newRec, zone_id: activeZone })
    }).then(r => r.json());
    if (r.ok) {
      show('Record hinzugefügt');
      setNewRec({ type:'A', name:'', content:'', ttl:'300' });
      setShowAdd(false);
      reload();
    } else show(r.errors?.[0]?.message || r.error || 'Fehler', false);
  };

  // Bulk TTL
  const doBulkTtl = async () => {
    if (!window.confirm(`TTL für alle Einträge von ${zones.find(z => z.id === activeZone)?.name || 'dieser Zone'} ändern?\n\nAlle Einträge: ${bulkTtl} s, MX: ${bulkMxTtl} s.`)) return;
    setBulkRunning(true);
    const r = await fetch('/api/it/cloudflare/bulk-ttl', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ zone_id: activeZone, ttl: bulkTtl, mx_ttl: bulkMxTtl })
    }).then(r => r.json());
    setBulkRunning(false);
    if (r.ok) {
      const ok  = r.results.filter(x => x.ok).length;
      const err = r.results.filter(x => !x.ok).length;
      show(`${ok} aktualisiert${err ? `, ${err} Fehler` : ''}`);
      reload();
    } else show(r.error || 'Fehler', false);
  };

  const filteredRecords = records.filter(r =>
    !filter || r.name.toLowerCase().includes(filter.toLowerCase()) ||
    r.content.toLowerCase().includes(filter.toLowerCase()) ||
    r.type.toLowerCase().includes(filter.toLowerCase())
  );

  const activeZoneName = zones.find(z => z.id === activeZone)?.name || '';

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ marginRight: 'auto', minWidth: 0 }}>
          {loadingZones ? <span className="ui-hint">Lade Zonen…</span>
            : zones.length === 0 ? <span className="ui-hint">Keine Zonen gefunden. Ist der Cloudflare-Zugang in der .env hinterlegt?</span>
            : <Chips label="Zone" value={activeZone} onChange={setActiveZone} items={zones.map(z => ({ id: z.id, label: z.name }))} />}
        </div>
        <button type="button" className="btn btn-secondary" onClick={reload} disabled={!activeZone || loading}>Neu laden</button>
      </div>
      <div aria-live="polite"><Meldung msg={toast} /></div>

      <Panel title={activeZoneName ? `DNS-Einträge ${activeZoneName}` : 'DNS-Einträge'} actions={
        <>
          <input className="form-input" style={{ width: 200 }} value={filter} onChange={e => setFilter(e.target.value)}
            placeholder="Name, Inhalt oder Typ" aria-label="Einträge filtern" />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAdd(!showAdd)} disabled={!activeZone} aria-expanded={showAdd}>
            {showAdd ? 'Abbrechen' : 'Neuer Eintrag'}
          </button>
        </>
      }>
        {showAdd && (
          <form onSubmit={e => { e.preventDefault(); addRec(); }}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', padding: 16, borderBottom: '1px solid var(--border)' }}>
            <Feld label="Typ" breite={110}>
              <select className="form-select" value={newRec.type} onChange={e => setNewRec(p => ({ ...p, type: e.target.value }))}>
                {ALL_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </Feld>
            <Feld label="Name">
              <input className="form-input" style={MONO} value={newRec.name} onChange={e => setNewRec(p => ({ ...p, name: e.target.value }))} placeholder="subdomain oder @" required />
            </Feld>
            <Feld label="Inhalt">
              <input className="form-input" style={MONO} value={newRec.content} onChange={e => setNewRec(p => ({ ...p, content: e.target.value }))} placeholder="IP, Hostname oder Wert" required />
            </Feld>
            <Feld label="TTL (s)" breite={110}>
              <input className="form-input" style={MONO} type="number" min="1" value={newRec.ttl} onChange={e => setNewRec(p => ({ ...p, ttl: e.target.value }))} />
            </Feld>
            <button type="submit" className="btn btn-primary">Anlegen</button>
          </form>
        )}

        {loading ? <Laedt text="Lade Einträge…" /> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table" style={{ minWidth: 760 }}>
              <thead><tr><th>Typ</th><th>Name</th><th>Inhalt</th><th>TTL</th><th className="r">Aktionen</th></tr></thead>
              <tbody>
                {filteredRecords.map(rec => (editId === rec.id ? (
                  <tr key={rec.id}>
                    <td><Tag>{rec.type}</Tag></td>
                    <td><input className="form-input" style={MONO} aria-label="Name" value={editData.name} onChange={e => setEditData(p => ({ ...p, name: e.target.value }))} /></td>
                    <td><input className="form-input" style={MONO} aria-label="Inhalt" value={editData.content} onChange={e => setEditData(p => ({ ...p, content: e.target.value }))} /></td>
                    <td><input className="form-input" style={{ ...MONO, width: 90 }} aria-label="TTL in Sekunden" type="number" min="1" value={editData.ttl} onChange={e => setEditData(p => ({ ...p, ttl: e.target.value }))} /></td>
                    <td>
                      <div className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={saveEdit}>Speichern</button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditId(null)}>Abbrechen</button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={rec.id}>
                    <td><Tag>{rec.type}</Tag></td>
                    <td style={{ ...MONO, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rec.name}>{rec.name}</td>
                    <td style={{ ...MONO, color: 'var(--text2)', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rec.content}>{rec.content}</td>
                    <td style={MONO}>{rec.ttl === 1 ? 'Auto' : `${rec.ttl} s`}</td>
                    <td>
                      <div className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                          setEditId(rec.id);
                          setEditData({ name: rec.name, content: rec.content, ttl: rec.ttl === 1 ? 300 : rec.ttl, type: rec.type });
                        }}>Ändern</button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteRec(rec.id)}>Löschen</button>
                      </div>
                    </td>
                  </tr>
                )))}
                {filteredRecords.length === 0 && (
                  <tr><td colSpan={5}>{filter ? 'Kein Eintrag passt zum Filter.' : 'Keine Einträge vorhanden.'}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {records.length > 0 && <p className="ui-hint" style={{ padding: '10px 16px' }}>{filteredRecords.length} von {records.length} Einträgen</p>}
      </Panel>

      <Panel title="TTL für alle Einträge der Zone">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', padding: 16 }}>
          <Feld label="Alle Einträge (s)" breite={150}>
            <input className="form-input" style={MONO} type="number" min="1" value={bulkTtl} onChange={e => setBulkTtl(e.target.value)} />
          </Feld>
          <Feld label="MX-Einträge (s)" breite={150}>
            <input className="form-input" style={MONO} type="number" min="1" value={bulkMxTtl} onChange={e => setBulkMxTtl(e.target.value)} />
          </Feld>
          <button type="button" className="btn btn-secondary" onClick={doBulkTtl} disabled={bulkRunning || !activeZone}>
            {bulkRunning ? 'Läuft…' : `Auf ${activeZoneName || 'die Zone'} anwenden`}
          </button>
          <span className="ui-hint" style={{ flex: '1 1 240px' }}>Kurze TTL vor einem Umzug setzen, damit Änderungen schnell ankommen; danach wieder hochsetzen.</span>
        </div>
      </Panel>
    </div>
  );
}
