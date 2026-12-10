import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import VorgangDateien from './VorgangDateien';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
// Vorgangsdetail Metallarbeiten (#368): Statusleiste, Fertigung (Geplant / In Arbeit / Fertig),
// Belege mit „Lösen“ bei Fehlzuordnung, Mehrfachbestellung, Abbrechen/Fortsetzen, Fotos & Dateien (#372).
// Alles außer der Fertigung kommt aus Lexware; „Jetzt abgleichen“ holt es sofort (#386).

const fmt = d => d ? new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const fmtZeit = d => d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const eur = n => n == null ? '' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const ART = { quotation: 'Angebot', orderconfirmation: 'Auftragsbestätigung', deliverynote: 'Lieferschein', invoice: 'Rechnung' };
const BELEG_STATUS = { draft: 'Entwurf', open: 'offen', accepted: 'angenommen', rejected: 'abgelehnt', voided: 'storniert', paid: 'bezahlt', paidoff: 'ausgebucht', overdue: 'überfällig' };
const ZUORDNUNG = { api: 'vom Portal angelegt', verknuepfung: 'über Verknüpfung', einleitung: 'über Vorgangsnummer', auto: 'automatisch', manuell: 'von Hand' };
const STUFEN = [['geplant', 'Geplant'], ['in_arbeit', 'In Arbeit'], ['fertig', 'Fertig']];
const TON = { ok: 'ok', warn: 'warn', rot: 'err' };
const Zurueck = () => <div><Link className="ui-link" style={{ fontSize: 14 }} to="/metallarbeiten/vorgaenge">‹ Alle Aufträge</Link></div>;
const Hinweis = ({ ton, children }) => <div className={`vd-note${ton ? ` vd-note--${ton}` : ''}`}>{children}</div>;

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error || 'Fehler'));
  return data;
}

const send = (url, method = 'POST', body = {}) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json);

export default function VorgangDetail() {
  const { id } = useParams();
  const [v, setV] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(null);

  const basis = `/api/metallarbeiten/vorgaenge/${id}`;
  const melde = text => { setSuccess(text); setTimeout(() => setSuccess(''), 6000); };

  const load = async () => {
    try { setV(await json(await fetch(basis))); setError(''); }
    catch (e) { setError(`Laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { setLoading(true); setV(null); load(); }, [id]);

  // Aktion ausfuehren; liefert die Route das Detail zurueck, direkt uebernehmen, sonst neu laden
  const tu = async (key, fn, text) => {
    setBusy(key); setError(''); setSuccess('');
    try {
      const r = await fn();
      if (r && r.statusleiste) setV(r); else if (r && r.detail?.statusleiste) setV(r.detail); else await load();
      if (text) melde(typeof text === 'function' ? text(r) : text);
    } catch (e) { setError(e.message); }
    finally { setBusy(null); }
  };

  const fertigung = stufe => tu(`f-${stufe}`, () => send(`${basis}/fertigung`, 'PUT', { stufe }));

  const loesen = b => {
    const nr = b.belegnummer || 'Entwurf';
    if (!window.confirm(`${ART[b.belegart]} ${nr} von ${v.vorgangsnummer} lösen?\n\nDer Beleg steht danach wieder unter „Belege zuordnen“. Der Sync hängt ihn nicht automatisch an diesen Vorgang zurück.`)) return;
    tu(`l-${b.id}`, () => send(`${basis}/belege/${b.id}/loesen`),
      r => r.zurueck_in_eingang ? `${nr} gelöst – steht jetzt unter „Belege zuordnen“.` : `${nr} von diesem Vorgang gelöst (gehört weiter zu anderen Vorgängen).`);
  };

  const abbrechen = () => {
    const grund = window.prompt(`Warum wird ${v.vorgangsnummer} abgebrochen?`);
    if (grund === null) return;
    tu('abbrechen', () => send(`${basis}/abbrechen`, 'POST', { grund }), 'Vorgang abgebrochen.');
  };

  const abgleichen = () => tu('sync', () => send(`${basis}/abgleichen`), ({ abgleich: a }) => {
    const teile = [
      a.geholt - a.neu > 0 && `${a.geholt - a.neu} aktualisiert`,
      a.neu > 0 && `${a.neu} neu`,
      a.geloescht > 0 && `${a.geloescht} in Lexware gelöscht`,
      a.zugeordnet > 0 && `${a.zugeordnet} zugeordnet`,
    ].filter(Boolean);
    const fehler = a.fehler > 0 ? ` ${a.fehler} Beleg(e) konnten nicht geholt werden.` : '';
    return (teile.length ? `Abgeglichen: ${teile.join(', ')}.` : 'Abgeglichen – keine Änderungen in Lexware.') + fehler;
  });

  const inLexware = art => {
    const was = art === 'angebot' ? 'Angebot' : 'Auftragsbestätigung';
    if (!window.confirm(`${was} für ${v.vorgangsnummer} als Entwurf in Lexware anlegen?`)) return;
    tu(`lex-${art}`, () => send(`${basis}/lexware`, 'POST', { art }),
      b => `${was} ${b.belegnummer || ''} als Entwurf in Lexware angelegt – dort weiter bearbeiten.`);
  };

  if (loading) return <Laedt text="Lade Vorgang…" />;
  if (!v) return <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}><Zurueck /><Meldung msg={{ ok: false, text: error || 'Vorgang nicht gefunden' }} /></div>;

  const offen = !v.abgebrochen_am;
  const hatAb = v.kette.AB.length > 0;
  const andere = v.angebot_vorgaenge.filter(x => x.id !== v.id);

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1080 }}>
      <Zurueck />
      <Seitenkopf titel={v.bezeichnung} text={`${v.kunde_name}${v.kdnr ? ` · KdNr ${v.kdnr}` : ''}`}>
        <Tag tone={TON[v.status.ton] || 'mute'}>{v.status.text}</Tag>
      </Seitenkopf>
      <div className="ui-aktionen" style={{ gap: '4px 16px', fontSize: 14, color: 'var(--text2)' }}>
        <b style={{ color: 'var(--text1)' }}>{v.vorgangsnummer}</b>
        {v.kunden_bestellnr && <span>Bestellnr. des Kunden: <b style={{ color: 'var(--text1)' }}>{v.kunden_bestellnr}</b></span>}
        <span>angelegt {fmt(v.erstellt_am)}{v.erstellt_von_name ? ` von ${v.erstellt_von_name}` : ''}</span>
      </div>

      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}

      {!offen && (
        <Hinweis ton="warn">
          <span className="ui-aktionen" style={{ justifyContent: 'space-between' }}>
            <span>Abgebrochen am {fmt(v.abgebrochen_am)}{v.abbruch_grund ? ` – ${v.abbruch_grund}` : ''}</span>
            <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => tu('fort', () => send(`${basis}/fortsetzen`), 'Vorgang läuft wieder.')}>Fortsetzen</button>
          </span>
        </Hinweis>
      )}
      {andere.length > 0 && (
        <Hinweis>
          Angebot {v.angebot_nr || 'Entwurf'} ist mehrfach bestellt: {v.angebot_vorgaenge.map((x, i) => (
            <span key={x.id}>{i > 0 && (i === v.angebot_vorgaenge.length - 1 ? ' und ' : ', ')}
              {x.id === v.id ? <b>{x.vorgangsnummer}</b> : <Link className="ui-link" to={`/metallarbeiten/vorgaenge/${x.id}`}>{x.vorgangsnummer}</Link>}
              {x.abgebrochen_am ? ' (abgebrochen)' : ''}</span>
          ))}
        </Hinweis>
      )}
      {(v.vorlage_nr || v.nachbestellungen.length > 0) && (
        <Hinweis>
          {v.vorlage_nr && <span>Nachbestellung von <Link className="ui-link" to={`/metallarbeiten/vorgaenge/${v.vorlage_vorgang_id}`}>{v.vorlage_nr}</Link>. </span>}
          {v.nachbestellungen.length > 0 && <span>Nachbestellt in {v.nachbestellungen.map((x, i) => (
            <span key={x.id}>{i > 0 && ', '}<Link className="ui-link" to={`/metallarbeiten/vorgaenge/${x.id}`}>{x.vorgangsnummer}</Link></span>
          ))}.</span>}
        </Hinweis>
      )}
      {v.annahmen?.length > 0 && v.annahmen.map(a => (
        <Hinweis key={a.id} ton="ok">
          Online angenommen am {fmtZeit(a.angenommen_am)}: Angebot {a.angebot_belegnummer} über {eur(a.angebot_betrag_brutto)}
          {a.kunden_bestellnr ? ` · Bestellnr. ${a.kunden_bestellnr}` : ''}{a.mit_pruefsumme ? '' : ' · ohne PDF-Prüfsumme'}
          {!v.ab_nr && ' – jetzt die AB aus dem Angebot anlegen.'}
        </Hinweis>
      ))}
      {v.vorschlaege > 0 && (
        <Hinweis>
          {v.vorschlaege === 1 ? 'Ein offener Beleg schlägt' : `${v.vorschlaege} offene Belege schlagen`} diesen Vorgang vor – <Link className="ui-link" to="/metallarbeiten/zuordnen">Belege zuordnen</Link>
        </Hinweis>
      )}

      <Panel>
        <ol className="vd-steps">
          {v.statusleiste.map(s => (
            <li key={s.schritt} className={`vd-step vd-step--${s.zustand}`}>
              <span className="vd-dot">{s.zustand === 'done' ? '✓' : ''}</span>
              <span className="vd-step-n">{s.schritt}</span>
              <span className="vd-step-i">{s.info}</span>
            </li>
          ))}
        </ol>
        <div className="ui-aktionen" style={{ padding: '12px 14px', borderTop: '1px solid var(--border)' }}>
          <span className="form-label" style={{ margin: 0, fontFamily: 'var(--font-head)', fontSize: 17, fontWeight: 600 }}>Fertigung</span>
          <div className="ui-aktionen" role="group" aria-label="Fertigung" style={{ gap: 6 }}>
            {STUFEN.map(([k, l]) => (
              <button key={k} type="button" className={`btn ${v.fertigung === k ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={v.fertigung === k} disabled={!!busy || !offen || (!hatAb && k !== 'geplant')}
                onClick={() => v.fertigung !== k && fertigung(k)}>{busy === `f-${k}` ? '…' : l}</button>
            ))}
          </div>
          <span className="ui-table-sub">
            {!offen ? 'Vorgang abgebrochen.'
              : !hatAb ? 'Geht erst nach der Auftragsbestätigung.'
              : v.fertigung === 'fertig' ? `Fertig seit ${fmt(v.fertigung_am)}${v.fertigung_von_name ? ` · ${v.fertigung_von_name}` : ''}`
              : v.fertigung === 'in_arbeit' ? `In Arbeit seit ${fmt(v.fertigung_begonnen_am)}${v.fertigung_von_name ? ` · ${v.fertigung_von_name}` : ''}`
              : 'Der einzige Schritt, der nicht aus Lexware kommt.'}
          </span>
        </div>
      </Panel>

      <Panel title="Belege" actions={<>
        <span className="ui-table-sub" style={{ alignSelf: 'center' }}>aus Lexware · nur lesen</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={abgleichen}
          title="Belege des Kunden sofort aus Lexware holen (sonst alle 15 Minuten)">{busy === 'sync' ? 'Gleiche ab…' : '↻ Jetzt abgleichen'}</button>
      </>}>
        {v.belege.length === 0 ? <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>Noch keine Belege.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table" style={{ minWidth: 760 }}>
              <thead><tr><th>Beleg</th><th>Nummer</th><th>Datum</th><th>Status</th><th className="r">Brutto</th><th>Zuordnung</th><th /></tr></thead>
              <tbody>
                {v.belege.map(b => (
                  <tr key={b.id} style={b.zaehlt ? undefined : { opacity: .5 }}>
                    <td><b>{ART[b.belegart]}</b></td>
                    <td style={b.zaehlt ? undefined : { textDecoration: 'line-through' }}>{b.belegnummer || 'Entwurf'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmt(b.belegdatum)}</td>
                    <td>{BELEG_STATUS[b.belegstatus] || b.belegstatus}{b.archiviert ? ' · archiviert' : ''}</td>
                    <td className="r">{eur(b.betrag_brutto)}</td>
                    <td className="ui-table-sub">{ZUORDNUNG[b.zuordnung] || b.zuordnung}</td>
                    <td className="r"><button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => loesen(b)}
                      title="Falsch zugeordnet? Zurück nach „Belege zuordnen“">{busy === `l-${b.id}` ? '…' : 'Lösen'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {offen && !v.ab_nr && (
          <div className="ui-aktionen" style={{ justifyContent: 'flex-end', padding: '10px 14px', borderTop: '1px solid var(--border)' }}>
            {!v.angebot_nr && !v.vorlage_nr ? (
              <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => inLexware('angebot')}>
                {busy === 'lex-angebot' ? 'Wird angelegt…' : 'In Lexware: Angebot'}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={!!busy}
                title={v.angebot_status === 'draft' ? 'Geht erst, wenn das Angebot in Lexware fertiggestellt ist' : ''}
                onClick={() => inLexware('ab')}>
                {busy === 'lex-ab' ? 'Wird angelegt…' : v.angebot_nr ? 'In Lexware: AB aus Angebot' : 'In Lexware: AB (Nachbestellung)'}
              </button>
            )}
          </div>
        )}
      </Panel>

      <VorgangDateien vorgangId={v.id} />

      {offen && (
        <div className="ui-aktionen" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={abbrechen}>Vorgang abbrechen</button>
        </div>
      )}
      <style>{css}</style>
    </div>
  );
}

const css = `
  .vd-note{font-size:15px;color:var(--text1);background:var(--bg1);border:1px solid var(--border);border-left:4px solid var(--text3);border-radius:8px;padding:10px 14px;}
  .vd-note--ok{border-left-color:var(--ok-fg);}
  .vd-note--warn{border-left-color:#d68c00;}
  .vd-steps{list-style:none;margin:0;padding:20px 14px 16px;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;}
  .vd-step{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;position:relative;min-width:0;}
  .vd-step:not(:first-child)::before{content:'';position:absolute;top:13px;right:calc(50% + 16px);left:calc(-50% + 16px);height:2px;background:var(--border);}
  .vd-step--done:not(:first-child)::before,.vd-step--current:not(:first-child)::before{background:var(--ok-fg);opacity:.6;}
  .vd-dot{width:26px;height:26px;border-radius:50%;border:2px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:var(--bg1);background:var(--bg2);}
  .vd-step--done .vd-dot{background:var(--ok-fg);border-color:var(--ok-fg);}
  .vd-step--current .vd-dot{border-color:var(--r);box-shadow:0 0 0 3px color-mix(in srgb, var(--r) 22%, transparent);}
  .vd-step--skip{opacity:.5;}
  .vd-step--skip .vd-dot{border-style:dashed;}
  .vd-step-n{font-family:var(--font-head);font-size:17px;font-weight:600;color:var(--text1);}
  .vd-step--todo .vd-step-n{color:var(--text2);}
  .vd-step-i{font-size:13px;color:var(--text2);overflow-wrap:anywhere;}
  @media (max-width:760px){
    .vd-steps{grid-template-columns:1fr;gap:0;padding:12px 14px;}
    .vd-step{flex-direction:row;text-align:left;gap:10px;padding:5px 0;}
    .vd-step:not(:first-child)::before{display:none;}
    .vd-step-n{min-width:90px;}
  }
`;
