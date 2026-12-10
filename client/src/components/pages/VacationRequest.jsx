// Persönlich → Mein Urlaub: Resturlaub, Antrag stellen (Urlaub oder Gleitzeitabbau), eigene Anträge stornieren.
// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
import { useState, useEffect } from 'react';
import { Panel, Tag } from '../ui';
import { Seitenkopf, Meldung, Laedt, Dialog } from './content/bausteine';

const STATUS={pending:{label:'Ausstehend',tone:'warn'},approved:{label:'Genehmigt',tone:'ok'},rejected:{label:'Abgelehnt',tone:'err'},cancelled:{label:'Storniert',tone:'mute'}};
// Gleitzeitkonto (#490): Minuten als +12:30 / −3:05
const fmtMin=m=>{const v=m>0?'+':m<0?'−':'';const a=Math.abs(Math.round(m));return `${v}${Math.floor(a/60)}:${String(a%60).padStart(2,'0')}`;};
const ART_LABEL={urlaub:'Urlaub',gleitzeitabbau:'Gleitzeitabbau'};
// Stundenweiser Gleitzeitabbau (#490): '12:00:00' -> '12:00'
const hhmm=t=>t?String(t).slice(0,5):'';
const zeitText=r=>r.abbau_von?`${hhmm(r.abbau_von)}–${hhmm(r.abbau_bis)} Uhr`:null;
const LEER={art:'urlaub',start_date:'',end_date:'',stundenweise:false,zeit_von:'',zeit_bis:'',reason:''};
const fmt=d=>d?new Date(d+'T00:00').toLocaleDateString('de-DE',{day:'2-digit',month:'short',year:'numeric'}):'';
const zahl=n=>String(n).replace('.',',');
const Marke=({status})=>{const s=STATUS[status]||STATUS.pending;return <Tag tone={s.tone}>{s.label}</Tag>;};
const Wahl=({aktiv,children,...rest})=><button type="button" aria-pressed={aktiv} className={`btn ${aktiv?'btn-primary':'btn-secondary'}`} {...rest}>{children}</button>;
const Zeile=({label,children})=><label style={{display:'grid',gap:4,minWidth:0}}><span className="form-label" style={{margin:0}}>{label}</span>{children}</label>;
const hinweis=rot=>({margin:0,fontSize:14,lineHeight:1.45,color:rot?'var(--err-fg)':'var(--text2)'});

export default function VacationRequest() {
  const [reqs,setReqs]=useState([]);
  const [loading,setLoading]=useState(true);
  const [submitting,setSubmitting]=useState(false);
  const [cancelling,setCancelling]=useState(null);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [showForm,setShowForm]=useState(false);
  const [cancelDlg,setCancelDlg]=useState(null);
  const [cancelReason,setCancelReason]=useState('');
  const [form,setForm]=useState(LEER);
  // Stundenweise nur beim Gleitzeitabbau an genau einem Tag
  const einTag=form.start_date&&(!form.end_date||form.end_date===form.start_date);
  const stunden=form.art==='gleitzeitabbau'&&form.stundenweise&&einTag;
  const zeitOk=!stunden||(form.zeit_von&&form.zeit_bis&&form.zeit_bis>form.zeit_von);
  const [saldo,setSaldo]=useState(null); // Resturlaub im laufenden Jahr
  const ladeSaldo=()=>{fetch('/api/vacation/saldo').then(r=>r.ok?r.json():null).then(setSaldo).catch(()=>{});};
  useEffect(()=>{ladeSaldo();},[]);
  const [konto,setKonto]=useState(null); // eigenes Gleitzeitkonto, null = keins aktiv
  useEffect(()=>{fetch('/api/vacation/gleitzeit').then(r=>r.ok?r.json():null).then(k=>setKonto(k&&k.aktiv?k:null)).catch(()=>{});},[]);

  const load=async()=>{try{setLoading(true);const r=await fetch('/api/vacation');if(!r.ok)throw new Error();setReqs(await r.json());}catch(e){setError('Laden fehlgeschlagen');}finally{setLoading(false);}};
  useEffect(()=>{load();},[]);

  // Arbeitstage vom Server: Mo–Fr ohne bayerische Feiertage (#490)
  const [preview,setPreview]=useState(null);
  useEffect(()=>{
    if(!form.start_date||!form.end_date||form.end_date<form.start_date||!zeitOk){setPreview(null);return;}
    let aktuell=true;
    const zeit=stunden?`&zeit_von=${form.zeit_von}&zeit_bis=${form.zeit_bis}`:'';
    fetch(`/api/vacation/arbeitstage?von=${form.start_date}&bis=${form.end_date}&art=${form.art}${zeit}`)
      .then(r=>r.ok?r.json():null).then(p=>{if(aktuell)setPreview(p);}).catch(()=>{if(aktuell)setPreview(null);});
    return()=>{aktuell=false;};
  },[form.start_date,form.end_date,form.art,stunden,form.zeit_von,form.zeit_bis,zeitOk]);

  const submit=async()=>{
    if(!form.start_date||!form.end_date){setError('Datum fehlt');return;}
    if(form.end_date<form.start_date){setError('Enddatum muss nach Startdatum liegen');return;}
    if(!zeitOk){setError('Uhrzeit bis muss nach von liegen');return;}
    setSubmitting(true);setError('');setSuccess('');
    const body={art:form.art,start_date:form.start_date,end_date:form.end_date,reason:form.reason,
      ...(stunden?{zeit_von:form.zeit_von,zeit_bis:form.zeit_bis}:{})};
    try{const r=await fetch('/api/vacation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!r.ok){const e=await r.json();throw new Error(e.error);}
    setSuccess(form.art==='gleitzeitabbau'?'Gleitzeitabbau beantragt.':'Urlaubsantrag eingereicht.');setShowForm(false);setForm(LEER);await load();ladeSaldo();setTimeout(()=>setSuccess(''),4000);
    }catch(e){setError(e.message);}finally{setSubmitting(false);}
  };

  const doCancel=async()=>{
    if(!cancelDlg)return;setCancelling(cancelDlg.id);
    try{const r=await fetch(`/api/vacation/${cancelDlg.id}/cancel`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:cancelReason})});
    if(!r.ok){const e=await r.json();throw new Error(e.error);}
    setSuccess('Urlaub storniert.');setCancelDlg(null);await load();ladeSaldo();setTimeout(()=>setSuccess(''),4000);
    }catch(e){setError(e.message);}finally{setCancelling(null);}
  };

  const d=preview?preview.tage:null;
  return (
    <div style={{display:'grid',gap:16,maxWidth:860}}>
      <Seitenkopf titel="Mein Urlaub" text="Anträge stellen und verwalten.">
        <button type="button" className={`btn ${showForm?'btn-secondary':'btn-primary'}`} onClick={()=>{setShowForm(v=>!v);setError('');}}>
          {showForm?'Abbrechen':'+ Antrag stellen'}
        </button>
      </Seitenkopf>
      {error&&<Meldung msg={{ok:false,text:error}}/>}
      {success&&<Meldung msg={{ok:true,text:success}}/>}
      {(saldo||konto)&&(
        <Panel>
          <div className="ui-kz-leiste">
            {saldo&&<div className="ui-kz ui-kz--gross"><span>Resturlaub {saldo.jahr}</span><b className={saldo.rest<0?'is-warn':undefined}>{zahl(saldo.rest)}</b>
              <span>{saldo.rest===1?'Tag':'Tage'} von {zahl(saldo.anspruch)}</span></div>}
            {saldo&&<div className="ui-kz ui-kz--gross"><span>Genehmigt</span><b>{zahl(saldo.genehmigt)}</b><span>{saldo.beantragt>0?`dazu ${zahl(saldo.beantragt)} beantragt`:'nichts weiter beantragt'}</span></div>}
            {konto&&<div className="ui-kz ui-kz--gross"><span>Gleitzeitkonto</span><b className={konto.minuten<0?'is-warn':undefined}>{fmtMin(konto.minuten)}</b><span>Stunden</span></div>}
          </div>
        </Panel>
      )}
      {showForm&&(
        <Panel title={form.art==='gleitzeitabbau'?'Neuer Gleitzeitabbau':'Neuer Urlaubsantrag'}>
          <div className="ui-panel-body ui-form">
            {konto&&(
              <div style={{display:'grid',gap:6}}>
                <span className="form-label" style={{margin:0}}>Art</span>
                <div className="ui-aktionen" role="group" aria-label="Art">
                  {Object.entries(ART_LABEL).map(([k,l])=>(
                    <Wahl key={k} aktiv={form.art===k} onClick={()=>setForm(f=>({...f,art:k}))}>{l}</Wahl>
                  ))}
                </div>
                {form.art==='gleitzeitabbau'&&<p style={hinweis()}>Gleitzeitkonto: <strong>{fmtMin(konto.minuten)} h</strong> · {stunden?'abgebucht wird die Dauer, höchstens das Tages-Soll. Den Rest des Tages normal stempeln.':'pro Tag wird das vereinbarte Tages-Soll abgebucht, kein Urlaubstag.'}</p>}
              </div>
            )}
            <div className="ui-spalten" style={{alignItems:'end'}}>
              <Zeile label="Von"><input type="date" className="form-input" value={form.start_date} onChange={e=>{const v=e.target.value;setForm(f=>({...f,start_date:v,...(f.stundenweise?{end_date:v}:{})}));}}/></Zeile>
              <Zeile label="Bis (einschließlich)"><input type="date" className="form-input" value={form.end_date} min={form.start_date} onChange={e=>setForm(f=>({...f,end_date:e.target.value}))}/></Zeile>
              {d!==null&&!stunden&&<div className="ui-kz" style={{padding:0,border:0}}><b>{d}</b><span>Arbeitstag{d!==1?'e':''}{preview.feiertage.length>0&&` · ohne ${preview.feiertage.map(f=>f.name).join(', ')}`}</span></div>}
              {stunden&&preview?.gleitzeit&&<div className="ui-kz" style={{padding:0,border:0}}><b>{fmtMin(preview.gleitzeit.minuten).replace('+','')}</b><span>Stunden</span></div>}
            </div>
            {form.art==='gleitzeitabbau'&&(
              <div style={{display:'grid',gap:10}}>
                <div className="ui-aktionen" role="group" aria-label="Dauer">
                  <Wahl aktiv={!form.stundenweise} onClick={()=>setForm(f=>({...f,stundenweise:false}))}>Ganzer Tag</Wahl>
                  <Wahl aktiv={form.stundenweise} disabled={!einTag} title={einTag?'':'Nur für einen einzelnen Tag'} onClick={()=>setForm(f=>({...f,stundenweise:true,end_date:f.start_date}))}>Stundenweise</Wahl>
                </div>
                {form.stundenweise&&!einTag&&<p style={hinweis(true)}>Stundenweise geht nur für einen einzelnen Tag (Von = Bis).</p>}
                {stunden&&(
                  <div className="ui-spalten">
                    <Zeile label="Frei ab"><input type="time" step="300" className="form-input" value={form.zeit_von} onChange={e=>setForm(f=>({...f,zeit_von:e.target.value}))}/></Zeile>
                    <Zeile label="Frei bis"><input type="time" step="300" className="form-input" value={form.zeit_bis} onChange={e=>setForm(f=>({...f,zeit_bis:e.target.value}))}/></Zeile>
                  </div>
                )}
              </div>
            )}
            {preview?.gleitzeit&&(
              <p style={hinweis(preview.gleitzeit.danach<0)}>
                Abbau <strong>{fmtMin(-preview.gleitzeit.minuten)} h</strong>
                {preview.gleitzeit.geplant>0&&<> · bereits geplant {fmtMin(-preview.gleitzeit.geplant)} h</>}
                {' · '}Konto voraussichtlich <strong>{fmtMin(preview.gleitzeit.stand)} → {fmtMin(preview.gleitzeit.danach)} h</strong>
                {preview.gleitzeit.danach<0&&' (danach im Minus)'}
              </p>
            )}
            <Zeile label="Anmerkung (optional)">
              <textarea className="form-textarea" value={form.reason} onChange={e=>setForm(f=>({...f,reason:e.target.value}))} placeholder="z. B. Familienurlaub…" rows={2}/>
            </Zeile>
            <div className="ui-aktionen" style={{justifyContent:'flex-end'}}>
              <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting}>{submitting?'Wird eingereicht…':'Antrag einreichen'}</button>
            </div>
          </div>
        </Panel>
      )}
      {loading?<Laedt text="Lade Anträge…"/>:(
        <Panel title={`Meine Anträge${reqs.length?` · ${reqs.length}`:''}`}>
          {reqs.length===0?<p style={{margin:0,padding:24,fontSize:15,color:'var(--text2)'}}>Noch keine Urlaubsanträge vorhanden.</p>:(
            <div style={{overflowX:'auto'}}>
              <table className="ui-table" style={{minWidth:560}}>
                <tbody>
                  {reqs.map(req=>(
                    <tr key={req.id} style={req.status==='cancelled'?{opacity:.65}:undefined}>
                      <td><b style={{whiteSpace:'nowrap'}}>{fmt(req.start_date)} – {fmt(req.end_date)}</b>
                        <div className="ui-table-sub">{req.art==='gleitzeitabbau'&&'Gleitzeitabbau · '}{zeitText(req)||`${req.days_count} Arbeitstag${req.days_count!==1?'e':''}`} · #{req.id}</div></td>
                      <td style={{color:'var(--text2)'}}>
                        {req.reason&&<div>{req.reason}</div>}
                        {req.status==='approved'&&req.approver_display&&<div className="ui-table-sub">Genehmigt von {req.approver_display}</div>}
                        {req.status==='rejected'&&req.note&&<div className="ui-table-sub" style={{color:'var(--err-fg)'}}>Abgelehnt: {req.note}</div>}
                        {req.status==='cancelled'&&<div className="ui-table-sub">Storniert{req.cancel_reason?`: ${req.cancel_reason}`:''}{req.canceller_display?` (von ${req.canceller_display})`:''}</div>}
                      </td>
                      <td><Marke status={req.status}/></td>
                      <td className="r">{['pending','approved'].includes(req.status)&&(
                        <button type="button" className="btn btn-secondary btn-sm" onClick={()=>{setCancelDlg(req);setCancelReason('');}}>Stornieren</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {cancelDlg&&(
        <Dialog titel={`${cancelDlg.art==='gleitzeitabbau'?'Gleitzeitabbau':'Urlaub'} stornieren`} onClose={()=>setCancelDlg(null)} breite={480}>
          <div className="ui-form">
            <p style={{margin:0,fontSize:15,color:'var(--text1)'}}>
              {fmt(cancelDlg.start_date)} – {fmt(cancelDlg.end_date)} ({zeitText(cancelDlg)||`${cancelDlg.days_count} ${cancelDlg.days_count===1?'Tag':'Tage'}`}) stornieren?
            </p>
            {cancelDlg.status==='approved'&&<div><Tag tone="warn">{cancelDlg.art==='gleitzeitabbau'?'Dieser Gleitzeitabbau':'Dieser Urlaub'} ist bereits genehmigt</Tag></div>}
            <Zeile label="Grund (optional)">
              <textarea className="form-textarea" value={cancelReason} onChange={e=>setCancelReason(e.target.value)} placeholder="Stornierungsgrund…" rows={2}/>
            </Zeile>
            <div className="ui-aktionen">
              <button type="button" className="btn btn-danger" onClick={doCancel} disabled={!!cancelling}>{cancelling===cancelDlg.id?'Storniere…':'Stornieren bestätigen'}</button>
              <button type="button" className="btn btn-secondary" style={{marginLeft:'auto'}} onClick={()=>setCancelDlg(null)}>Abbrechen</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
