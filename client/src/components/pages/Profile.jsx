// Persönlich → Profil: eigene Stammdaten, Pausen-Schalter, dazu E-Mail-Signatur und Visitenkarte.
// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Panel, Tag } from '../ui';
import { Seitenkopf, Meldung, Laedt } from './content/bausteine';
import MailSignature from './MailSignature';
const Visitenkarte = lazy(() => import('./Visitenkarte'));

const fmt = d => d ? new Date(d).toLocaleDateString('de-DE',{day:'2-digit',month:'long',year:'numeric'}) : '–';
const Field = ({label,children}) => (
  <label style={{display:'grid',gap:4,minWidth:0}}><span className="form-label" style={{margin:0}}>{label}</span>{children}</label>
);
const RO = ({value}) => <span style={{fontSize:15,color:'var(--text1)',overflowWrap:'anywhere'}}>{value||'–'}</span>;

export default function Profile() {
  const { user } = useAuth();
  const [profile,setProfile]=useState(null);
  const [form,setForm]=useState({});
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [editMode,setEditMode]=useState(false);
  const authName=user?.name||user?.preferred_username||'';
  const authEmail=user?.email||'';
  const groups=user?.groups||[];
  const roleLabel=['Geschäftsführung','Backoffice'].some(g=>groups.includes(g))?'Administrator':groups.includes('Gashandel')?'Gashandel':groups.includes('webeditor')?'Web Editor':'Mitarbeiter';
  const displayName=profile?.display_name||authName;
  const sigInitial=useMemo(()=>profile?{name:displayName,role:profile.position_title,mobil:profile.phone_mobile,tel:profile.phone,mail:profile.email||authEmail,department:profile.department}:null,[profile,displayName,authEmail]);

  const load=useCallback(async()=>{
    try{setLoading(true);const r=await fetch('/api/profile');if(!r.ok)throw new Error('Fehler');
    const d=await r.json();setProfile(d);
    setForm({display_name:d.display_name||'',phone:d.phone||'',phone_mobile:d.phone_mobile||'',
             email:d.email||authEmail,address_street:d.address_street||'',address_zip:d.address_zip||'',
             address_city:d.address_city||'',address_country:d.address_country||'Deutschland'});
    }catch(e){setError(e.message);}finally{setLoading(false);}
  },[authEmail]);
  useEffect(()=>{load();},[load]);

  const save=async()=>{
    setSaving(true);setError('');setSuccess('');
    try{const r=await fetch('/api/profile',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});
    if(!r.ok){const e=await r.json();throw new Error(e.error||'Fehler');}
    const u=await r.json();setProfile(u);setEditMode(false);
    setSuccess('Profil gespeichert.');setTimeout(()=>setSuccess(''),3500);
    }catch(e){setError(e.message);}finally{setSaving(false);}
  };
  const [pauseBusy,setPauseBusy]=useState(false);
  const setzePause=async(an)=>{
    setPauseBusy(true);setError('');
    try{const r=await fetch('/api/profile',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({auto_pause_30:an})});
    if(!r.ok){const e=await r.json().catch(()=>({}));throw new Error(e.error||'Speichern fehlgeschlagen');}
    setProfile(await r.json());
    }catch(e){setError(e.message);}finally{setPauseBusy(false);}
  };
  const cancel=()=>{setEditMode(false);setError('');load();};
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));

  if(loading) return <Laedt text="Lade Profil…"/>;

  return (
    <div style={{display:'grid',gap:16,maxWidth:980}}>
      <Seitenkopf titel={displayName} text={profile?.start_date?`Dabei seit ${fmt(profile.start_date)}`:undefined}>
        <div className="ui-aktionen">
          {!editMode?<button type="button" className="btn btn-primary" onClick={()=>setEditMode(true)}>Bearbeiten</button>:
          <><button type="button" className="btn btn-secondary" onClick={cancel} disabled={saving}>Abbrechen</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving?'Speichere…':'Speichern'}</button></>}
        </div>
      </Seitenkopf>
      <div className="ui-aktionen" style={{gap:6}}>
        <Tag tone="ok">{roleLabel}</Tag>
        {groups.map(g=><Tag key={g}>{g}</Tag>)}
      </div>
      {error&&<Meldung msg={{ok:false,text:error}}/>}
      {success&&<Meldung msg={{ok:true,text:success}}/>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,340px),1fr))',gap:16,alignItems:'start'}}>
        <Panel title="Identität">
          <div className="ui-panel-body ui-form">
            <Field label="Anzeigename (öffentlich)">
              {editMode?<><input className="form-input" value={form.display_name} onChange={e=>set('display_name',e.target.value)} placeholder={authName}/>
              <span className="ui-hint">Leer lassen = Authentik-Name wird verwendet</span></>:<RO value={profile?.display_name||authName}/>}
            </Field>
            <Field label="Authentik-Benutzername"><RO value={user?.preferred_username}/></Field>
            <Field label="Vollständiger Name (Authentik)"><RO value={authName}/></Field>
            <Field label="Abteilung"><RO value={profile?.department}/></Field>
            <Field label="Position"><RO value={profile?.position_title}/></Field>
          </div>
        </Panel>
        <Panel title="Kontakt und E-Mail">
          <div className="ui-panel-body ui-form">
            <Field label="E-Mail-Adresse">
              {editMode?<><input className="form-input" type="email" value={form.email} onChange={e=>set('email',e.target.value)}/>
              <span className="ui-hint">Wird mit Authentik synchronisiert</span></>:<RO value={profile?.email||authEmail}/>}
            </Field>
            <Field label="Telefon (Büro)">
              {editMode?<input className="form-input" type="tel" value={form.phone} onChange={e=>set('phone',e.target.value)} placeholder="+49 8053 …"/>:<RO value={profile?.phone}/>}
            </Field>
            <Field label="Mobiltelefon">
              {editMode?<input className="form-input" type="tel" value={form.phone_mobile} onChange={e=>set('phone_mobile',e.target.value)} placeholder="+49 151 …"/>:<RO value={profile?.phone_mobile}/>}
            </Field>
          </div>
        </Panel>
        <Panel title="Postanschrift">
          <div className="ui-panel-body ui-form">
            <Field label="Straße und Hausnummer">
              {editMode?<input className="form-input" value={form.address_street} onChange={e=>set('address_street',e.target.value)} placeholder="Musterstraße 1"/>:<RO value={profile?.address_street}/>}
            </Field>
            <div style={{display:'grid',gridTemplateColumns:'110px minmax(0,1fr)',gap:12}}>
              <Field label="PLZ">
                {editMode?<input className="form-input" value={form.address_zip} onChange={e=>set('address_zip',e.target.value)} placeholder="83075" maxLength={10}/>:<RO value={profile?.address_zip}/>}
              </Field>
              <Field label="Ort">
                {editMode?<input className="form-input" value={form.address_city} onChange={e=>set('address_city',e.target.value)} placeholder="Bad Endorf"/>:<RO value={profile?.address_city}/>}
              </Field>
            </div>
            <Field label="Land">
              {editMode?<input className="form-input" value={form.address_country} onChange={e=>set('address_country',e.target.value)}/>:<RO value={profile?.address_country||'Deutschland'}/>}
            </Field>
          </div>
        </Panel>
        <Panel title="Zeiterfassung">
          <div className="ui-panel-body ui-form">
            <label className="ui-check" style={pauseBusy?{cursor:'wait'}:undefined}>
              <input type="checkbox" checked={Boolean(Number(profile?.auto_pause_30))} disabled={pauseBusy} onChange={e=>setzePause(e.target.checked)}/>
              Automatisch 30 Minuten Pause buchen
            </label>
            <p className="ui-hint">Das Pausenfeld bei „Zeit nachtragen“ ist dann mit 30 Minuten vorbelegt, und beim Ausstempeln werden bei mehr als 6 Stunden mindestens 30 Minuten Pause abgezogen. Wirkt sofort, ohne Bearbeiten-Knopf.</p>
          </div>
        </Panel>
        <Panel title="System">
          <div className="ui-panel-body ui-form">
            <Field label="Mitarbeiter-ID"><RO value={profile?.id}/></Field>
            <Field label="Authentik UID"><RO value={profile?.authentik_uid?`${profile.authentik_uid.substring(0,18)}…`:''}/></Field>
            <Field label="Eintrittsdatum"><RO value={fmt(profile?.start_date)}/></Field>
            <Field label="Profil angelegt"><RO value={fmt(profile?.created_at)}/></Field>
            <Field label="Zuletzt geändert"><RO value={fmt(profile?.updated_at)}/></Field>
          </div>
        </Panel>
      </div>
      <MailSignature initial={sigInitial}/>
      <Suspense fallback={null}><Visitenkarte initial={sigInitial}/></Suspense>
    </div>
  );
}
