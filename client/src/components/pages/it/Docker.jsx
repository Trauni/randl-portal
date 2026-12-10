// IT → Docker (#677 neuer Look): Container ansehen, starten, stoppen, Protokolle lesen, Updates einspielen (#396).
import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';
import { Meldung, Laedt, Dialog, Chips } from '../content/bausteine';
import { fmtZeit } from './itHilfen';

const ZUSTAND = { running: ['ok', 'läuft'], exited: ['err', 'gestoppt'], paused: ['warn', 'pausiert'], restarting: ['warn', 'startet neu'], created: ['mute', 'angelegt'], dead: ['err', 'defekt'] };

function Protokoll({ container, onClose }) {
  const [logs, setLogs] = useState('Lädt…');
  const [lines, setLines] = useState('150');

  useEffect(() => {
    let aktuell = true;
    setLogs('Lädt…');
    fetch(`/api/it/docker/logs?id=${encodeURIComponent(container.id)}&lines=${lines}`)
      .then(r => r.json())
      .then(d => { if (aktuell) setLogs(d.ok ? d.logs || '(keine Ausgabe)' : `Fehler: ${d.error}`); })
      .catch(e => { if (aktuell) setLogs(`Fehler: ${e.message}`); });
    return () => { aktuell = false; };
  }, [container.id, lines]);

  return (
    <Dialog titel={`Protokoll: ${container.name}`} onClose={onClose} breite={980}>
      <div style={{ marginBottom: 10 }}>
        <Chips label="Zeilen" value={lines} onChange={setLines} items={['50', '100', '150', '300'].map(n => ({ id: n, label: `${n} Zeilen` }))} />
      </div>
      <pre className="ui-ausgabe" style={{ maxHeight: '62vh' }}>{logs}</pre>
    </Dialog>
  );
}

function Rueckmeldung({ title, result, onClose }) {
  return (
    <Dialog titel={title} onClose={onClose} breite={420}>
      <div aria-live="polite">
        {result === null ? <p className="ui-hint">Wird ausgeführt…</p>
          : <Meldung msg={result === true ? { ok: true, text: 'Erledigt.' } : { ok: false, text: String(result) }} />}
      </div>
      {result !== null && <div className="ui-aktionen" style={{ marginTop: 14 }}><button type="button" className="btn btn-secondary" onClick={onClose}>Schließen</button></div>}
    </Dialog>
  );
}

// Update-Stand je Container (#396)
function UpdateZelle({ u, onUpdate }) {
  if (!u) return <span className="ui-table-sub">–</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
      {u.status === 'aktuell' && <Tag tone="ok">aktuell</Tag>}
      {u.status === 'update' && <span title="Für den gleichen Tag gibt es ein neueres Image"><Tag tone="warn">neues Image</Tag></span>}
      {u.neue_version && <span title="Neue Version: Tag in docker-compose bzw. .env anpassen und den Stack neu starten (bewusst ohne Knopf)"><Tag tone="warn">{u.neue_version} verfügbar</Tag></span>}
      {u.status === 'lokal' && <span title={u.hinweis}><Tag>lokal gebaut</Tag></span>}
      {u.status === 'fehler' && <span title={u.hinweis}><Tag>nicht prüfbar</Tag></span>}
      {u.hinweis && ['aktuell', 'version', 'update'].includes(u.status) && <span className="ui-table-sub" style={{ maxWidth: 220 }}>{u.hinweis}</span>}
      {u.kann_aktualisieren && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUpdate(u)}>Aktualisieren</button>}
      {u.status === 'update' && u.gesperrt && <span className="ui-table-sub">{u.gesperrt}</span>}
      {u.watchtower === 'aus' && <span className="ui-table-sub" title="Watchtower-Label enable=false: wird nicht automatisch aktualisiert">Auto-Update aus</span>}
    </div>
  );
}

function UpdateVerlauf({ job, onClose }) {
  const fertig = job?.fertig;
  return (
    <Dialog titel={`Update: ${job?.name}`} onClose={fertig ? onClose : () => {}} breite={780}>
      <div aria-live="polite" style={{ marginBottom: 10 }}>
        {!fertig ? <p className="ui-hint">Läuft… Das Laden des Images kann einige Minuten dauern.</p>
          : <Meldung msg={job.ok ? { ok: true, text: 'Fertig.' } : { ok: false, text: 'Fehlgeschlagen, Einzelheiten stehen unten.' }} />}
      </div>
      <pre className="ui-ausgabe" style={{ minHeight: 120, maxHeight: '55vh' }}>{(job?.log || []).join('\n') || '…'}</pre>
      {fertig && <div className="ui-aktionen" style={{ marginTop: 14 }}><button type="button" className="btn btn-secondary" onClick={onClose}>Schließen</button></div>}
    </Dialog>
  );
}

export default function Docker() {
  const [containers, setContainers] = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState('');
  const [logsFor,    setLogsFor]    = useState(null);
  const [actionMod,  setActionMod]  = useState(null); // { title, result }
  const [filter,     setFilter]     = useState('');
  const [upd,        setUpd]        = useState(null);  // Ergebnis der Update-Pruefung
  const [updJob,     setUpdJob]     = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/it/docker');
      const d = await r.json();
      if (!d.ok) throw new Error(d.error);
      setContainers(d.containers);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const loadUpdates = async (check) => {
    try {
      const r = await fetch('/api/it/docker/updates' + (check ? '/check' : ''), { method: check ? 'POST' : 'GET' });
      const d = await r.json();
      if (d.ok) setUpd(d);
    } catch {}
  };
  useEffect(() => { loadUpdates(false); }, []);
  // waehrend die Pruefung laeuft, alle 3 s nachsehen
  useEffect(() => {
    if (!upd?.laeuft) return;
    const t = setTimeout(() => loadUpdates(false), 3000);
    return () => clearTimeout(t);
  }, [upd]);

  const startUpdate = async (u) => {
    const hinweis = u.watchtower === 'aus' ? '\n\nDieser Container ist bewusst vom Auto-Update ausgenommen.' : '';
    if (!window.confirm(`${u.name} jetzt aktualisieren?\n\nImage ${u.image} wird neu geladen und der Container neu erstellt – er ist dabei kurz nicht erreichbar.${hinweis}`)) return;
    const r = await fetch('/api/it/docker/update', { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ name: u.name }) }).then(x => x.json()).catch(e => ({ ok:false, error:e.message }));
    if (!r.ok) { setActionMod({ title:`Update: ${u.name}`, result: r.error }); loadUpdates(false); return; }
    setUpdJob(r.job);
  };
  useEffect(() => {
    if (!updJob || updJob.fertig) return;
    const t = setTimeout(async () => {
      const r = await fetch('/api/it/docker/update/' + updJob.id).then(x => x.json()).catch(() => null);
      if (r?.ok) {
        setUpdJob(r.job);
        if (r.job.fertig) { load(); loadUpdates(false); }
      }
    }, 2000);
    return () => clearTimeout(t);
  }, [updJob]);
  const updByName = Object.fromEntries((upd?.container || []).map(u => [u.name, u]));
  const updCount = (upd?.container || []).filter(u => u.status === 'update' || u.neue_version).length;

  const doAction = async (action, container) => {
    const labels = { restart:'Neustart', stop:'Stoppen', start:'Starten' };
    if (action !== 'start' && !window.confirm(`${container.name} wirklich ${action === 'stop' ? 'stoppen' : 'neu starten'}? Der Dienst ist dann ${action === 'stop' ? 'nicht mehr' : 'kurz nicht'} erreichbar.`)) return;
    setActionMod({ title:`${labels[action]}: ${container.name}`, result:null });
    try {
      const r = await fetch('/api/it/docker/action', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action, id: container.id })
      }).then(r => r.json());
      setActionMod(p => ({ ...p, result: r.ok || r.error }));
      if (r.ok) setTimeout(load, 1500);
    } catch (e) { setActionMod(p => ({ ...p, result: e.message })); }
  };

  const running = containers.filter(c => c.state === 'running').length;
  const filtered = containers.filter(c =>
    !filter || c.name.toLowerCase().includes(filter.toLowerCase()) ||
    c.image.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {logsFor && <Protokoll container={logsFor} onClose={() => setLogsFor(null)} />}
      {actionMod && <Rueckmeldung {...actionMod} onClose={() => setActionMod(null)} />}
      {updJob && <UpdateVerlauf job={updJob} onClose={() => setUpdJob(null)} />}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span className="ui-hint" style={{ marginRight: 'auto' }} aria-live="polite">
          {containers.length} Container, {running} laufen ·{' '}
          {upd?.laeuft ? `prüfe Updates…${upd.fortschritt ? ` ${upd.fortschritt.fertig}/${upd.fortschritt.gesamt}` : ''}`
            : upd?.geprueft_am ? `Updates geprüft ${fmtZeit(upd.geprueft_am)}: ${updCount ? `${updCount} mit Update` : 'alles aktuell'}`
            : 'Updates noch nicht geprüft'}
        </span>
        <input className="form-input" style={{ width: 200 }} value={filter} onChange={e => setFilter(e.target.value)}
          placeholder="Name oder Image" aria-label="Container filtern" />
        <button type="button" className="btn btn-secondary" onClick={() => loadUpdates(true)} disabled={upd?.laeuft}>Updates prüfen</button>
        <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>Neu laden</button>
      </div>
      {upd?.fehler && <Meldung msg={{ ok: false, text: `Update-Prüfung: ${upd.fehler}` }} />}
      {error && <Meldung msg={{ ok: false, text: `${error} – Docker ist für das Portal nicht erreichbar (Nutzer in der Gruppe docker?).` }} />}

      {loading && !containers.length ? <Laedt text="Lade Container…" /> : (
        <Panel>
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table" style={{ minWidth: 860 }}>
              <thead>
                <tr><th>Name</th><th>Image</th><th>Zustand</th><th className="r">CPU</th><th className="r">RAM</th><th>Update</th><th className="r">Aktionen</th></tr>
              </thead>
              <tbody>
                {filtered.map(c => {
                  const [ton, wort] = ZUSTAND[c.state] || ['mute', c.state];
                  return (
                    <tr key={c.id}>
                      <td><b>{c.name}</b><br /><span className="ui-table-sub">{c.id}</span></td>
                      <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.image}>{c.image}</td>
                      <td><Tag tone={ton}>{wort}</Tag><br /><span className="ui-table-sub">{c.status}</span></td>
                      <td className="r">{c.cpu}</td>
                      <td className="r">{c.mem}</td>
                      <td><UpdateZelle u={updByName[c.name]} onUpdate={startUpdate} /></td>
                      <td>
                        <div className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          {c.state === 'running' ? (
                            <>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => doAction('restart', c)}>Neustart</button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => doAction('stop', c)}>Stoppen</button>
                            </>
                          ) : (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => doAction('start', c)}>Starten</button>
                          )}
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLogsFor(c)}>Protokoll</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr><td colSpan={7}>{filter ? 'Kein Container passt zum Filter.' : 'Keine Container vorhanden.'}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
