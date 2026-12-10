import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt, Chips } from '../content/bausteine';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
// Alle Auftraege Metallarbeiten: Suche, Filter und Belegkette pro Zeile (#367), Vorgang anlegen
// (Auftrag per Telefon/Mail, #384) und den ersten Beleg „In Lexware anlegen“ (#365). Klick → Detail (#368).

const fmt = d => d ? new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const STATUS = { draft: 'Entwurf', open: 'offen', accepted: 'angenommen', rejected: 'abgelehnt', voided: 'storniert' };
const ARTEN = [['alle', 'Alle'], ['AN', 'Angebote'], ['AB', 'Auftragsbestätigungen'], ['LS', 'Lieferscheine'], ['RE', 'Rechnungen']];
const KETTE = [['AN', 'Angebot'], ['AB', 'Auftragsbestätigung'], ['LS', 'Lieferschein'], ['RE', 'Rechnung']];
const RE_STATUS = { ...STATUS, paid: 'bezahlt', paidoff: 'ausgebucht', overdue: 'überfällig' };
const TON = { ok: 'ok', warn: 'warn', rot: 'err' };
const Zeile = ({ label, children }) => <label style={{ display: 'grid', gap: 4, minWidth: 0 }}><span className="form-label" style={{ margin: 0 }}>{label}</span>{children}</label>;

// Treffer markieren (erste Fundstelle, ohne Gross/Klein)
function Hl({ text, q }) {
  const t = String(text ?? '');
  const i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return t;
  return <>{t.slice(0, i)}<mark>{t.slice(i, i + q.length)}</mark>{t.slice(i + q.length)}</>;
}

// AN → AB → LS → RE; Nummern im Tooltip, bei mehreren LS/RE die Anzahl
function Kette({ v, q }) {
  const ql = q.toLowerCase();
  return (
    <div className="mv-chain">
      {KETTE.map(([k, name], i) => {
        const docs = v.kette[k];
        const hit = ql && docs.some(d => (d.nr || '').toLowerCase().includes(ql));
        const skip = k === 'AN' && v.an_entfaellt;
        const title = docs.length
          ? docs.map(d => `${name} ${d.nr || 'Entwurf'} · ${RE_STATUS[d.status] || d.status}`).join('\n')
          : `${name} ${skip ? 'entfällt (Nachbestellung)' : 'fehlt'}`;
        return (
          <span key={k} className="mv-chain-step">
            {i > 0 && <i />}
            <span className={hit ? 'hit' : docs.length ? 'on' : skip ? 'skip' : ''} title={title}>
              {k}{docs.length > 1 ? <sup>{docs.length}</sup> : null}
            </span>
          </span>
        );
      })}
    </div>
  );
}

const leer = () => ({ kunde_id: '', bezeichnung: '', kunden_bestellnr: '', grundlage: 'neu', angebot_beleg_id: '', vorlage_vorgang_id: '' });

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error || 'Fehler'));
  return data;
}

export default function Vorgaenge() {
  const navigate = useNavigate();
  const [vorgaenge, setVorgaenge] = useState([]);
  const [info, setInfo] = useState({ gesamt: 0, mehr: false });
  const [q, setQ] = useState('');
  const [suche, setSuche] = useState(''); // verzoegert, damit nicht jeder Tastendruck laedt
  const [art, setArt] = useState('alle');
  const [status, setStatus] = useState('laufend');
  const [kunden, setKunden] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(leer());
  const [auswahl, setAuswahl] = useState({ angebote: [], vorgaenge: [] });
  const [submitting, setSubmitting] = useState(false);
  const [lexBusy, setLexBusy] = useState(null); // `${id}-${art}` waehrend „In Lexware anlegen“

  const melde = text => { setSuccess(text); setTimeout(() => setSuccess(''), 6000); };

  const load = async () => {
    try {
      setLoading(true);
      const p = new URLSearchParams({ q: suche, art, status });
      const r = await json(await fetch(`/api/metallarbeiten/vorgaenge?${p}`));
      setVorgaenge(r.treffer); setInfo({ gesamt: r.gesamt, mehr: r.mehr });
    } catch (e) { setError(`Laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    const t = setTimeout(() => setSuche(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => { load(); }, [suche, art, status]);

  useEffect(() => {
    fetch('/api/metallarbeiten/vorgaenge/kunden').then(json).then(setKunden).catch(() => setKunden([]));
  }, []);

  // Angebote und fruehere Vorgaenge des gewaehlten Kunden
  useEffect(() => {
    setAuswahl({ angebote: [], vorgaenge: [] });
    if (!form.kunde_id) return;
    fetch(`/api/metallarbeiten/vorgaenge/auswahl?kunde_id=${form.kunde_id}`).then(json).then(setAuswahl).catch(() => {});
  }, [form.kunde_id]);

  const set = (feld, wert) => setForm(f => ({ ...f, [feld]: wert }));
  const setKunde = id => setForm(f => ({ ...f, kunde_id: id, angebot_beleg_id: '', vorlage_vorgang_id: '' }));

  const submit = async () => {
    if (!form.kunde_id) { setError('Bitte einen MB-Kunden wählen'); return; }
    if (!form.bezeichnung.trim()) { setError('Bitte eine Bezeichnung eingeben'); return; }
    if (form.grundlage === 'angebot' && !form.angebot_beleg_id) { setError('Bitte ein Angebot wählen'); return; }
    if (form.grundlage === 'vorlage' && !form.vorlage_vorgang_id) { setError('Bitte den Vorgang wählen, der nachbestellt wird'); return; }
    setSubmitting(true); setError(''); setSuccess('');
    try {
      const v = await json(await fetch('/api/metallarbeiten/vorgaenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kunde_id: form.kunde_id,
          bezeichnung: form.bezeichnung,
          kunden_bestellnr: form.kunden_bestellnr,
          angebot_beleg_id: form.grundlage === 'angebot' ? form.angebot_beleg_id : null,
          vorlage_vorgang_id: form.grundlage === 'vorlage' ? form.vorlage_vorgang_id : null,
        }),
      }));
      melde(`Vorgang ${v.vorgangsnummer} angelegt.`);
      setShowForm(false); setForm(leer()); await load();
    } catch (e) { setError(e.message); }
    finally { setSubmitting(false); }
  };

  const inLexware = async (v, art) => {
    const was = art === 'angebot' ? 'Angebot' : 'Auftragsbestätigung';
    if (!window.confirm(`${was} für ${v.vorgangsnummer} als Entwurf in Lexware anlegen?`)) return;
    setLexBusy(`${v.id}-${art}`); setError(''); setSuccess('');
    try {
      const b = await json(await fetch(`/api/metallarbeiten/vorgaenge/${v.id}/lexware`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ art }),
      }));
      melde(`${was} ${b.belegnummer || ''} als Entwurf in Lexware angelegt – dort weiter bearbeiten.`);
      await load();
    } catch (e) { setError(e.message); }
    finally { setLexBusy(null); }
  };

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1280 }}>
      <Seitenkopf titel="Alle Aufträge" text="Maschinenbau: Vorgänge mit Belegkette aus Lexware.">
        <button type="button" className={`btn ${showForm ? 'btn-secondary' : 'btn-primary'}`} onClick={() => { setShowForm(v => !v); setError(''); }}>
          {showForm ? 'Abbrechen' : '+ Neuer Vorgang'}
        </button>
      </Seitenkopf>

      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}

      {showForm && (
        <Panel title="Neuer Vorgang">
          <div className="ui-panel-body ui-form">
            <div className="ui-spalten">
              <Zeile label="MB-Kunde">
                <select className="form-select" value={form.kunde_id} onChange={e => setKunde(e.target.value)}>
                  <option value="">– wählen –</option>
                  {kunden.map(k => <option key={k.id} value={k.id}>{k.name}{k.kdnr ? ` (${k.kdnr})` : ''}</option>)}
                </select>
                {kunden.length === 0 && <span className="ui-hint">Noch keine MB-Kunden – erst unter MB-Kunden den Merker setzen.</span>}
              </Zeile>
              <Zeile label="Bestellnr. des Kunden (optional)">
                <input className="form-input" value={form.kunden_bestellnr} maxLength={100} placeholder="z. B. 4711"
                  onChange={e => set('kunden_bestellnr', e.target.value)} />
              </Zeile>
            </div>
            <Zeile label="Bezeichnung">
              <input className="form-input" value={form.bezeichnung} maxLength={255} placeholder="z. B. Geländer Terrasse, verzinkt"
                onChange={e => set('bezeichnung', e.target.value)} />
            </Zeile>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="form-label" style={{ margin: 0 }}>Grundlage</span>
              <div className="ui-aktionen" role="radiogroup" aria-label="Grundlage" style={{ gap: '8px 20px' }}>
                {[['neu', 'Neu – Angebot folgt'], ['angebot', 'Aus Angebot'], ['vorlage', 'Nachbestellung']].map(([w, t]) => (
                  <label key={w} className="ui-check"><input type="radio" name="grundlage" checked={form.grundlage === w} onChange={() => set('grundlage', w)} /> {t}</label>
                ))}
              </div>
            </div>
            {form.grundlage === 'angebot' && (
              <select className="form-select" aria-label="Angebot" value={form.angebot_beleg_id} onChange={e => set('angebot_beleg_id', e.target.value)} disabled={!form.kunde_id}>
                <option value="">{form.kunde_id ? (auswahl.angebote.length ? '– Angebot wählen –' : 'Keine Angebote in Lexware') : 'Erst Kunde wählen'}</option>
                {auswahl.angebote.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.belegnummer || 'Entwurf'} · {fmt(a.belegdatum)} · {STATUS[a.belegstatus] || a.belegstatus}{a.vorgaenge > 0 ? ` · schon ${a.vorgaenge}× bestellt` : ''}
                  </option>
                ))}
              </select>
            )}
            {form.grundlage === 'vorlage' && (
              <select className="form-select" aria-label="Vorgang, der nachbestellt wird" value={form.vorlage_vorgang_id} onChange={e => set('vorlage_vorgang_id', e.target.value)} disabled={!form.kunde_id}>
                <option value="">{form.kunde_id ? (auswahl.vorgaenge.length ? '– Vorgang wählen –' : 'Noch keine Vorgänge') : 'Erst Kunde wählen'}</option>
                {auswahl.vorgaenge.map(v => <option key={v.id} value={v.id}>{v.vorgangsnummer} · {v.bezeichnung}</option>)}
              </select>
            )}
            <div className="ui-aktionen" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting}>
                {submitting ? 'Wird angelegt…' : 'Vorgang anlegen'}
              </button>
            </div>
          </div>
        </Panel>
      )}

      <Panel>
        <div className="ui-panel-body ui-form">
          <div className="ui-aktionen">
            <input className="form-input" style={{ flex: '1 1 280px', width: 'auto' }} type="search" value={q} onChange={e => setQ(e.target.value)} aria-label="Suche"
              placeholder="Belegnummer, Vorgang, Bestellnr., Kunde, Bezeichnung …" />
            <select className="form-select" style={{ flex: '0 1 200px', width: 'auto' }} value={status} onChange={e => setStatus(e.target.value)} aria-label="Status">
              <option value="laufend">Laufend</option>
              <option value="abgeschlossen">Abgeschlossen</option>
              <option value="abgebrochen">Abgebrochen</option>
              <option value="alle">Alle Status</option>
            </select>
          </div>
          <Chips label="Belegart" value={art} onChange={setArt} items={ARTEN.map(([id, label]) => ({ id, label }))} />
          <p className="ui-hint" role="status">
            {loading ? 'Lade …' : `${info.gesamt} ${info.gesamt === 1 ? 'Vorgang' : 'Vorgänge'}${suche ? ` für „${suche}“` : ''}`}
            {!loading && info.mehr && ' · nur die neuesten angezeigt, bitte Suche eingrenzen'}
          </p>
        </div>
      </Panel>

      {loading && vorgaenge.length === 0 ? <Laedt text="Lade Vorgänge…" />
        : vorgaenge.length === 0 ? <Panel><p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{suche || art !== 'alle' || status !== 'alle'
          ? 'Kein Vorgang gefunden. Nicht zugeordnete Belege stehen unter „Belege zuordnen“.'
          : 'Noch keine Vorgänge vorhanden.'}</p></Panel>
        : <Panel className="mv-table">
          <div className="mv-row mv-head"><span>Vorgang</span><span>Kunde</span><span>Bezeichnung</span><span>Belegkette</span><span>Status</span><span>Aktualisiert</span></div>
          {vorgaenge.map(v => {
            const offen = !v.abgebrochen_am;
            return (
              <div key={v.id} className="mv-item">
                <div className="mv-row mv-click" role="link" tabIndex={0}
                  onClick={() => navigate(`/metallarbeiten/vorgaenge/${v.id}`)}
                  onKeyDown={e => e.key === 'Enter' && navigate(`/metallarbeiten/vorgaenge/${v.id}`)}>
                  <span className="mv-c">
                    <b><Hl text={v.vorgangsnummer} q={suche} /></b>
                    {v.kunden_bestellnr && <span className="ui-table-sub">Bestellnr. <Hl text={v.kunden_bestellnr} q={suche} /></span>}
                    {v.vorlage_nr && <span className="ui-table-sub">Nachbestellung von {v.vorlage_nr}</span>}
                  </span>
                  <span className="mv-c">
                    <span><Hl text={v.kunde_name} q={suche} /></span>
                    {v.kdnr && <span className="ui-table-sub">KdNr <Hl text={v.kdnr} q={suche} /></span>}
                  </span>
                  <b className="mv-bez"><Hl text={v.bezeichnung} q={suche} /></b>
                  <Kette v={v} q={suche} />
                  <span><Tag tone={TON[v.status.ton] || 'mute'}>{v.status.text}</Tag></span>
                  <span className="ui-table-sub">{fmt(v.aktualisiert)}</span>
                </div>
                {offen && !v.ab_nr && (
                  <div className="ui-aktionen" style={{ padding: '0 14px 11px', justifyContent: 'flex-end' }}>
                    {/* Neuer Vorgang beginnt immer mit einem Angebot (Konzept Entscheidung 2);
                        AB nur aus dem Angebot oder bei einer Nachbestellung */}
                    {!v.angebot_nr && !v.vorlage_nr ? (
                      <button type="button" className="btn btn-primary btn-sm" disabled={!!lexBusy} onClick={() => inLexware(v, 'angebot')}>
                        {lexBusy === `${v.id}-angebot` ? 'Wird angelegt…' : 'In Lexware: Angebot'}
                      </button>
                    ) : (
                      <button type="button" className="btn btn-primary btn-sm" disabled={!!lexBusy}
                        title={v.angebot_status === 'draft' ? 'Geht erst, wenn das Angebot in Lexware fertiggestellt ist' : ''}
                        onClick={() => inLexware(v, 'ab')}>
                        {lexBusy === `${v.id}-ab` ? 'Wird angelegt…' : v.angebot_nr ? 'In Lexware: AB aus Angebot' : 'In Lexware: AB (Nachbestellung)'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Panel>}

      <style>{`
        .mv-table{overflow:hidden;}
        .mv-row{display:grid;grid-template-columns:140px minmax(0,1.1fr) minmax(0,1.5fr) 170px 190px 110px;gap:12px;align-items:center;padding:11px 14px;font-size:15px;color:var(--text1);}
        .mv-head{font-family:var(--font-head);font-size:16px;font-weight:600;color:var(--text2);border-bottom:1px solid var(--border);}
        .mv-item{border-bottom:1px solid var(--border);}
        .mv-item:last-child{border-bottom:none;}
        .mv-item:hover{background:var(--bg2);}
        .mv-click{cursor:pointer;}
        .mv-click:focus-visible{outline:2px solid var(--r);outline-offset:-2px;}
        .mv-c{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere;}
        .mv-bez{min-width:0;overflow-wrap:anywhere;}
        .mv-row mark{background:var(--warn-bg);color:inherit;border-radius:2px;padding:0 1px;}
        .mv-chain{display:flex;align-items:center;}
        .mv-chain-step{display:flex;align-items:center;}
        .mv-chain-step i{display:block;width:8px;height:1px;background:var(--border);}
        .mv-chain-step span{font-size:12px;font-weight:700;padding:3px 6px;border-radius:4px;border:1px dashed var(--border);color:var(--text2);cursor:default;}
        .mv-chain-step span.on{border:1px solid transparent;background:var(--ok-bg);color:var(--ok-fg);}
        .mv-chain-step span.hit{border:1px solid transparent;background:var(--warn-bg);color:var(--warn-fg);}
        .mv-chain-step span.skip{opacity:.5;text-decoration:line-through;}
        .mv-chain-step sup{font-size:9px;margin-left:1px;}
        @media (max-width:900px){
          .mv-head{display:none;}
          .mv-row{grid-template-columns:minmax(0,1fr);gap:6px;}
        }
      `}</style>
    </div>
  );
}
