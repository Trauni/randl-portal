// HR → Urlaubskalender: Zeitleiste über vier Monate und Antragsliste mit Genehmigen, Ablehnen, Stornieren.
// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
import { useState, useEffect, useCallback } from 'react';
import { Panel, Tabs, Tag } from '../ui';
import { Seitenkopf, Meldung, Laedt, Chips, Dialog } from './content/bausteine';

const STATUS = {
  pending:   { label: 'Ausstehend', tone: 'warn' },
  approved:  { label: 'Genehmigt',  tone: 'ok' },
  rejected:  { label: 'Abgelehnt',  tone: 'err' },
  cancelled: { label: 'Storniert',  tone: 'mute' },
};
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const fmt = d => (d ? new Date(d + 'T00:00').toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const fmtS = d => (d ? new Date(d + 'T00:00').toLocaleDateString('de-DE', { day: '2-digit', month: 'short' }) : '');
const tagMonat = d => (d ? `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.` : '');
const uhr = t => String(t).slice(0, 5);
const dauer = r => (r.abbau_von ? `${uhr(r.abbau_von)}–${uhr(r.abbau_bis)} Uhr` : null);
const Marke = ({ status }) => { const st = STATUS[status] || STATUS.pending; return <Tag tone={st.tone}>{st.label}</Tag>; };
const heuteIso = () => new Date().toLocaleDateString('sv-SE');
const plusTage = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const namen = liste => [...new Set(liste.map(r => r.emp_display || r.emp_full || r.emp_name || '–'))];
const leer = text => <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{text}</p>;

export default function VacationCalendar() {
  const [view,setView]=useState('timeline');
  const [all,setAll]=useState([]);
  const [tl,setTl]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [actId,setActId]=useState(null);
  const [note,setNote]=useState('');
  const [cancelDlg,setCancelDlg]=useState(null);
  const [cancelR,setCancelR]=useState('');
  const now=new Date();
  const [tlY,setTlY]=useState(now.getFullYear());
  const [tlM,setTlM]=useState(now.getMonth());
  const VM=4;

  const loadAll=useCallback(async()=>{
    try{setLoading(true);const r=await fetch('/api/vacation/all');if(!r.ok)throw new Error();setAll(await r.json());}
    catch{setError('Laden fehlgeschlagen');}finally{setLoading(false);}
  },[]);

  const loadTl=useCallback(async()=>{
    const from=new Date(tlY,tlM,1).toISOString().split('T')[0];
    const lm=(tlM+VM-1)%12,ly=tlY+Math.floor((tlM+VM-1)/12);
    const to=new Date(ly,lm+1,0).toISOString().split('T')[0];
    try{const r=await fetch(`/api/vacation/timeline?from=${from}&to=${to}`);if(!r.ok)throw new Error();setTl(await r.json());}catch{}
  },[tlY,tlM]);

  useEffect(()=>{loadAll();},[loadAll]);
  useEffect(()=>{if(view==='timeline')loadTl();},[view,loadTl]);

  const doAction=async(id,action)=>{
    setActId(id);setError('');setSuccess('');
    try{const r=await fetch(`/api/vacation/${id}/${action}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({note})});
    if(!r.ok){const e=await r.json();throw new Error(e.error);}
    setSuccess(action==='approve'?'Genehmigt.':'Abgelehnt.');setNote('');
    await loadAll();if(view==='timeline')await loadTl();setTimeout(()=>setSuccess(''),4000);
    }catch(e){setError(e.message);}finally{setActId(null);}
  };

  const doCancel=async()=>{
    if(!cancelDlg)return;setActId(cancelDlg.id);
    try{const r=await fetch(`/api/vacation/${cancelDlg.id}/cancel`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:cancelR})});
    if(!r.ok){const e=await r.json();throw new Error(e.error);}
    setSuccess('Storniert.');setCancelDlg(null);
    await loadAll();if(view==='timeline')await loadTl();setTimeout(()=>setSuccess(''),4000);
    }catch(e){setError(e.message);}finally{setActId(null);}
  };

  const tlPrev=()=>{if(tlM===0){setTlY(y=>y-1);setTlM(11);}else setTlM(m=>m-1);};
  const tlNext=()=>{if(tlM===11){setTlY(y=>y+1);setTlM(0);}else setTlM(m=>m+1);};
  const pending=all.filter(r=>r.status==='pending');

  // Wer fehlt heute, wer in den nächsten 14 Tagen (nur genehmigte Anträge)
  const heute = heuteIso(), bald = plusTage(14);
  const genehmigt = all.filter(r => r.status === 'approved');
  const fehltHeute = namen(genehmigt.filter(r => r.start_date <= heute && r.end_date >= heute));
  const fehltBald = namen(genehmigt.filter(r => r.start_date > heute && r.start_date <= bald));
  const kurz = liste => (liste.length ? liste.slice(0, 3).join(', ') + (liste.length > 3 ? ` und ${liste.length - 3} weitere` : '') : 'niemand');

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Seitenkopf titel="Urlaubskalender" text="Wer fehlt wann, und welche Anträge warten auf eine Entscheidung." />
      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}
      {loading ? <Laedt text="Lade…" /> : (<>
        <Panel>
          <div className="ui-kz-leiste">
            <div className="ui-kz ui-kz--gross"><span>Offene Anträge</span><b className={pending.length ? 'is-warn' : undefined}>{pending.length}</b>
              <span>{pending.length ? 'warten auf Entscheidung' : 'nichts zu entscheiden'}</span></div>
            <div className="ui-kz ui-kz--gross"><span>Heute abwesend</span><b>{fehltHeute.length}</b><span>{kurz(fehltHeute)}</span></div>
            <div className="ui-kz ui-kz--gross"><span>Urlaub beginnt in 14 Tagen</span><b>{fehltBald.length}</b><span>{kurz(fehltBald)}</span></div>
          </div>
        </Panel>

        {pending.length > 0 && (
          <Panel title={`Zu entscheiden · ${pending.length}`}>
            <div style={{ overflowX: 'auto' }}>
              <table className="ui-table" style={{ minWidth: 720 }}>
                <tbody>
                  {pending.map(req => (
                    <tr key={req.id}>
                      <td><b>{req.emp_display || req.emp_full || '–'}</b>{req.emp_department && <div className="ui-table-sub">{req.emp_department}</div>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmt(req.start_date)} – {fmt(req.end_date)}
                        <div className="ui-table-sub">{req.art === 'gleitzeitabbau' ? 'Gleitzeitabbau · ' : ''}{dauer(req) || `${req.days_count} Arbeitstag${req.days_count !== 1 ? 'e' : ''}`}</div></td>
                      <td style={{ color: 'var(--text2)' }}>{req.reason || '—'}</td>
                      <td className="r">
                        <span className="ui-aktionen" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'nowrap' }}>
                          <button type="button" className="btn btn-primary btn-sm" disabled={!!actId} onClick={() => doAction(req.id, 'approve')}>{actId === req.id ? '…' : 'Genehmigen'}</button>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={!!actId} onClick={() => doAction(req.id, 'reject')}>Ablehnen</button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)' }}>
              <input className="form-input" aria-label="Anmerkung zur Entscheidung" placeholder="Anmerkung zur Entscheidung (optional, gilt für den nächsten Klick)" value={note} onChange={e => setNote(e.target.value)} style={{ flex: '1 1 260px', width: 'auto' }} />
            </div>
          </Panel>
        )}

        <Panel>
          <Tabs label="Ansicht" value={view} onChange={setView}
            items={[{ id: 'timeline', label: 'Zeitleiste' }, { id: 'list', label: 'Alle Anträge' }]} />
        </Panel>
        {view === 'timeline'
          ? <TlView tl={tl} tlY={tlY} tlM={tlM} VM={VM} onPrev={tlPrev} onNext={tlNext} onToday={() => { setTlY(now.getFullYear()); setTlM(now.getMonth()); }} onCancel={r => { setCancelDlg(r); setCancelR(''); }} />
          : <ListView all={all} actId={actId} note={note} setNote={setNote} onApprove={id => doAction(id, 'approve')} onReject={id => doAction(id, 'reject')} onCancel={r => { setCancelDlg(r); setCancelR(''); }} />}
      </>)}
      {cancelDlg && (
        <Dialog titel={cancelDlg.status === 'pending' ? 'Urlaubsantrag' : 'Urlaub stornieren'} onClose={() => setCancelDlg(null)} breite={480}>
          <div className="ui-form">
            <p style={{ margin: 0, fontSize: 15, color: 'var(--text1)' }}>
              <strong>{cancelDlg.emp_display || cancelDlg.emp_full}</strong>: {fmt(cancelDlg.start_date)} – {fmt(cancelDlg.end_date)} ({cancelDlg.art === 'gleitzeitabbau' ? 'Gleitzeitabbau, ' : ''}{dauer(cancelDlg) || `${cancelDlg.days_count} ${cancelDlg.days_count === 1 ? 'Tag' : 'Tage'}`})
            </p>
            {cancelDlg.status === 'approved' && <div><Tag tone="warn">Bereits genehmigter Urlaub</Tag></div>}
            {cancelDlg.status === 'pending' && <div><Tag tone="warn">Noch nicht genehmigt</Tag></div>}
            <label style={{ display: 'grid', gap: 4 }}>
              <span className="form-label" style={{ margin: 0 }}>Stornierungsgrund</span>
              <textarea className="form-textarea" value={cancelR} onChange={e => setCancelR(e.target.value)} placeholder="Grund…" rows={2} />
            </label>
            <div className="ui-aktionen">
              {cancelDlg.status === 'pending' && (
                <button type="button" className="btn btn-primary" disabled={!!actId} onClick={async () => { await doAction(cancelDlg.id, 'approve'); setCancelDlg(null); }}>
                  {actId === cancelDlg.id ? '…' : 'Genehmigen'}
                </button>
              )}
              <button type="button" className="btn btn-danger" onClick={doCancel} disabled={!!actId}>{actId === cancelDlg.id ? 'Storniere…' : 'Stornieren'}</button>
              <button type="button" className="btn btn-secondary" style={{ marginLeft: 'auto' }} onClick={() => setCancelDlg(null)}>Abbrechen</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

const BALKEN = {
  pending:  { background: 'var(--warn-bg)', border: '1.5px solid #d68c00', color: 'var(--warn-fg)' },
  approved: { background: 'var(--ok-bg)', border: '1.5px solid var(--ok-fg)', color: 'var(--ok-fg)' },
};

function TlView({ tl, tlY, tlM, VM, onPrev, onNext, onToday, onCancel }) {
  if (!tl) return <Panel>{leer('Keine Daten für die Zeitleiste.')}</Panel>;
  const { employees, requests } = tl;
  const months = [];
  for (let i = 0; i < VM; i++) { const m = (tlM + i) % 12, y = tlY + Math.floor((tlM + i) / 12), days = new Date(y, m + 1, 0).getDate(); months.push({ y, m, days, label: `${MONTHS[m]} ${y}` }); }
  const total = months.reduce((s, m) => s + m.days, 0);
  const ws = new Date(months[0].y, months[0].m, 1);
  const we = new Date(months[months.length - 1].y, months[months.length - 1].m, months[months.length - 1].days);
  const geo = (s, e) => {
    const cs = new Date(s + 'T00:00') < ws ? ws : new Date(s + 'T00:00');
    const ce = new Date(e + 'T00:00') > we ? we : new Date(e + 'T00:00');
    const sd = Math.round((cs - ws) / 86400000), ed = Math.round((ce - ws) / 86400000) + 1;
    return { left: `${(sd / total) * 100}%`, width: `${Math.max((ed - sd) / total * 100, 0.3)}%` };
  };
  const now = new Date();
  const todayOff = (now >= ws && now <= we) ? `${(Math.round((now - ws) / 86400000) / total) * 100}%` : null;
  const byEmp = {}; requests.forEach(r => { if (!byEmp[r.emp_id]) byEmp[r.emp_id] = []; byEmp[r.emp_id].push(r); });
  const sorted = [...employees].sort((a, b) => (a.department || '').localeCompare(b.department || '') || (a.name || '').localeCompare(b.name || ''));
  const LW = 170;
  // Wochenenden einmal berechnen, sie sind in jeder Zeile gleich
  const wochenenden = [];
  const monatsanfang = [];
  let tagNr = 0;
  months.forEach((m, i) => { if (i) monatsanfang.push(months.slice(0, i).reduce((x, mm) => x + mm.days, 0)); });
  months.forEach(m => { for (let d = 1; d <= m.days; d++, tagNr++) { const wt = new Date(m.y, m.m, d).getDay(); if (wt === 0 || wt === 6) wochenenden.push(tagNr); } });

  return (
    <Panel title={`${MONTHS[tlM]} ${tlY} – ${months[months.length - 1].label}`}
      actions={<>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onPrev}>← Zurück</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onToday}>Heute</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onNext}>Weiter →</button>
      </>}>
      {employees.length === 0 ? leer('Keine Urlaube im Zeitraum.') : (
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 760 }}>
            <div style={{ display: 'flex', paddingLeft: LW, borderBottom: '1px solid var(--border)' }}>
              {months.map((m, i) => (
                <div key={i} style={{ width: `${(m.days / total) * 100}%`, padding: '8px', textAlign: 'center', borderLeft: '1px solid var(--border)', fontFamily: 'var(--font-head)', fontSize: 16, fontWeight: 600, color: 'var(--text2)' }}>{m.label}</div>
              ))}
            </div>
            {sorted.map((emp, zeile) => {
              const vs = byEmp[emp.id] || [];
              const neueAbteilung = zeile === 0 || (sorted[zeile - 1].department || '') !== (emp.department || '');
              return (
                <div key={emp.id}>
                  {neueAbteilung && (
                    <div style={{ padding: '5px 12px', background: 'var(--bg2)', borderTop: zeile ? '1px solid var(--border)' : 0, borderBottom: '1px solid var(--border)', fontFamily: 'var(--font-head)', fontSize: 15, fontWeight: 600, color: 'var(--text2)' }}>
                      {emp.department || 'Ohne Abteilung'}
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'stretch', height: 42, borderTop: neueAbteilung ? 0 : '1px solid var(--border)' }}>
                    <div title={emp.name} style={{ width: LW, flex: 'none', display: 'flex', alignItems: 'center', padding: '0 12px', borderRight: '1px solid var(--border)', fontSize: 15, color: 'var(--text1)' }}>
                      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{emp.name}</span>
                    </div>
                    <div style={{ position: 'relative', flex: 1 }}>
                      {wochenenden.map(t => <div key={t} aria-hidden="true" style={{ position: 'absolute', left: `${(t / total) * 100}%`, width: `${(1 / total) * 100}%`, top: 0, bottom: 0, background: 'var(--bg2)' }} />)}
                      {monatsanfang.map(t => <div key={t} aria-hidden="true" style={{ position: 'absolute', left: `${(t / total) * 100}%`, top: 0, bottom: 0, width: 1, background: 'var(--border)' }} />)}
                      {todayOff && <div aria-hidden="true" style={{ position: 'absolute', left: todayOff, top: 0, bottom: 0, width: 2, background: 'var(--r)', zIndex: 5 }} />}
                      {vs.filter(v => v.status === 'pending' || v.status === 'approved').map(v => {
                        const g = geo(v.start_date, v.end_date);
                        const st = STATUS[v.status] || STATUS.pending;
                        const info = `${v.art === 'gleitzeitabbau' ? 'Gleitzeitabbau · ' : ''}${fmtS(v.start_date)}–${fmtS(v.end_date)} · ${dauer(v) || `${v.days_count}T`} · ${st.label}${v.reason ? ` · ${v.reason}` : ''}`;
                        const breit = parseFloat(g.width) >= 7.5;
                        return (
                          <button key={v.id} type="button" title={`${info} · Klicken für Details`} aria-label={`${emp.name}: ${info}`}
                            onClick={() => onCancel({ ...v, emp_display: v.emp_name })}
                            style={{ position: 'absolute', left: g.left, width: g.width, minWidth: 8, top: '12%', height: '76%', ...(BALKEN[v.status] || BALKEN.pending), borderRadius: 4, display: 'flex', alignItems: 'center', padding: '0 0 0 5px', overflow: 'hidden', cursor: 'pointer', zIndex: 3, font: 'inherit', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {v.art === 'gleitzeitabbau' ? 'GZ ' : ''}{breit ? `${tagMonat(v.start_date)}–${tagMonat(v.end_date)}` : v.abbau_von ? '½' : `${v.days_count}T`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', fontSize: 13, color: 'var(--text2)', gap: 16 }}>
        {['pending', 'approved'].map(k => (
          <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span aria-hidden="true" style={{ width: 14, height: 14, borderRadius: 3, ...BALKEN[k] }} />{STATUS[k].label}
          </span>
        ))}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span aria-hidden="true" style={{ width: 2, height: 14, background: 'var(--r)' }} />Heute</span>
        <span>T = Arbeitstage · GZ = Gleitzeitabbau · ½ = stundenweise · Balken anklicken für Details</span>
      </div>
    </Panel>
  );
}

function ListView({ all, actId, note, setNote, onApprove, onReject, onCancel }) {
  const [filter, setFilter] = useState('all');
  const [expand, setExpand] = useState(null);
  const filtered = filter === 'all' ? all : all.filter(r => r.status === filter);
  return (
    <Panel>
      <div className="ui-panel-head">
        <Chips label="Status" value={filter} onChange={setFilter}
          items={['all', 'pending', 'approved', 'rejected', 'cancelled'].map(f => ({ id: f, label: f === 'all' ? 'Alle' : STATUS[f].label, count: f === 'all' ? all.length : all.filter(r => r.status === f).length }))} />
      </div>
      {filtered.length === 0 ? leer('Keine Einträge.') : filtered.map((req, i) => {
        const on = expand === req.id;
        const eName = req.emp_display || req.emp_full || '–';
        return (
          <div key={req.id} style={{ borderTop: i ? '1px solid var(--border)' : 0 }}>
            <button type="button" aria-expanded={on} onClick={() => setExpand(on ? null : req.id)}
              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 16px', width: '100%', padding: '12px 14px', background: on ? 'var(--bg2)' : 'transparent', border: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'var(--text1)' }}>
              <span style={{ flex: '1 1 180px', minWidth: 0 }}>
                <b style={{ fontSize: 15 }}>{eName}</b>
                {req.emp_department && <span className="ui-table-sub" style={{ display: 'block' }}>{req.emp_department}</span>}
              </span>
              <span style={{ flex: '2 1 240px', minWidth: 0 }}>
                <span style={{ fontSize: 15 }}>{fmt(req.start_date)} – {fmt(req.end_date)}</span>
                <span className="ui-table-sub" style={{ display: 'block' }}>
                  {req.art === 'gleitzeitabbau' && <strong>Gleitzeitabbau · </strong>}{dauer(req) || `${req.days_count} Arbeitstag${req.days_count !== 1 ? 'e' : ''}`}
                </span>
              </span>
              <Marke status={req.status} />
              <span aria-hidden="true" style={{ fontSize: 11, color: 'var(--text2)' }}>{on ? '▲' : '▼'}</span>
            </button>
            {on && (
              <div className="ui-form" style={{ padding: '4px 14px 14px', background: 'var(--bg2)', gap: 10 }}>
                {req.reason && <p style={{ margin: 0, fontSize: 15 }}><strong>Anmerkung:</strong> {req.reason}</p>}
                {req.status === 'approved' && req.approver_display && <p className="ui-hint">Genehmigt von {req.approver_display}</p>}
                {req.status === 'cancelled' && <p className="ui-hint">Storniert{req.cancel_reason ? `: ${req.cancel_reason}` : ''}{req.canceller_display ? ` (von ${req.canceller_display})` : ''}</p>}
                {req.status === 'pending' && (
                  <div className="ui-aktionen">
                    <input className="form-input" aria-label="Anmerkung" placeholder="Anmerkung (optional)" value={note} onChange={e => setNote(e.target.value)} style={{ flex: '1 1 200px', width: 'auto' }} />
                    <button type="button" className="btn btn-primary" onClick={() => onApprove(req.id)} disabled={!!actId}>{actId === req.id ? '…' : 'Genehmigen'}</button>
                    <button type="button" className="btn btn-secondary" onClick={() => onReject(req.id)} disabled={!!actId}>Ablehnen</button>
                  </div>
                )}
                {['pending', 'approved'].includes(req.status) && (
                  <div><button type="button" className="btn btn-danger btn-sm" onClick={() => onCancel(req)}>Stornieren</button></div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </Panel>
  );
}
