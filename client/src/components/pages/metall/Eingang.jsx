import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
// „Eingang“ (#371): Anfragen, Nachbestellungen, Online-Annahmen und Freischaltungs-Anfragen aus dem
// Kundenbereich. Von hier zum Vorgang („In Lexware anlegen“) bzw. zu den Metallkunden („Zugang anlegen“),
// danach als erledigt markieren. Eine verworfene Anfrage im Vorgang abbrechen, dann hier „Abgelehnt“.

const fmtZeit = d => d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const eur = x => x == null ? '' : Number(x).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const ART = { anfrage: 'Neue Anfrage', nachbestellung: 'Nachbestellung', annahme: 'Angebot angenommen', freischaltung: 'Freischaltung Maschinenbau' };
const TON = { anfrage: 'mute', nachbestellung: 'mute', annahme: 'ok', freischaltung: 'warn' };
const leer = text => <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{text}</p>;
const STATUS = { erledigt: 'erledigt', abgelehnt: 'abgelehnt', neu: 'neu' };

// Sidebar-Zaehler neu laden lassen
const meldeAenderung = () => window.dispatchEvent(new Event('metall-eingang-geaendert'));

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Fehler');
  return data;
}
const post = url => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(json);

function MailHinweis({ e }) {
  if (e.mail_gesendet_am) return null;
  if (e.mail_fehler) return <div className="ui-table-sub" style={{ color: 'var(--err-fg)' }}>Mail ans Büro fehlgeschlagen: {e.mail_fehler}</div>;
  return <div className="ui-table-sub">Mail ans Büro noch nicht bestätigt</div>;
}

function Ziel({ e }) {
  if (e.art === 'freischaltung') return <Link className="btn btn-primary" to="/metallarbeiten/kunden">Zu MB-Kunden</Link>;
  if (e.vorgang_id) return <Link className="btn btn-primary" to={`/metallarbeiten/vorgaenge/${e.vorgang_id}`}>Zum Vorgang</Link>;
  return null;
}

export default function Eingang() {
  const [daten, setDaten] = useState({ neu: [], bearbeitet: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(null);
  const [zeigeBearbeitet, setZeigeBearbeitet] = useState(false);

  const melde = text => { setSuccess(text); setTimeout(() => setSuccess(''), 6000); };

  const load = async () => {
    try {
      setLoading(true);
      setDaten(await json(await fetch('/api/metallarbeiten/eingang')));
    } catch (e) { setError(`Laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const setze = async (e, aktion, text) => {
    setBusy(e.id); setError(''); setSuccess('');
    try {
      await post(`/api/metallarbeiten/eingang/${e.id}/${aktion}`);
      melde(text);
      await load();
      meldeAenderung();
    } catch (err) { setError(err.message); }
    finally { setBusy(null); }
  };

  const titel = e => `${ART[e.art]}${e.vorgangsnummer ? ` · ${e.vorgangsnummer}` : ''}`;

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 980 }}>
      <Seitenkopf titel="Eingang" text="Maschinenbau: Anfragen, Nachbestellungen, Annahmen und Freischaltungen aus dem Kundenbereich.">
        <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>Neu laden</button>
      </Seitenkopf>

      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}

      {loading ? <Laedt text="Lade Eingang…" />
        : daten.neu.length === 0 ? <Panel>{leer('Nichts Neues.')}</Panel>
        : daten.neu.map(e => (
          <Panel key={e.id}>
            <div className="ui-panel-body" style={{ display: 'grid', gap: 4, fontSize: 15, color: 'var(--text1)' }}>
              <div className="ui-aktionen" style={{ gap: 8 }}>
                <Tag tone={TON[e.art]}>{ART[e.art]}</Tag>
                <b>{e.vorgangsnummer ? `${e.vorgangsnummer} · ` : ''}{e.kunde_name || 'unbekannter Kunde'}{e.kdnr ? ` (${e.kdnr})` : ''}</b>
              </div>
              <div className="ui-table-sub" style={{ overflowWrap: 'anywhere' }}>
                {fmtZeit(e.erstellt_am)}
                {e.bezeichnung ? ` · ${e.bezeichnung}` : ''}
                {e.kunden_bestellnr ? ` · Bestellnr. ${e.kunden_bestellnr}` : ''}
                {e.kunde_email ? ` · ${e.kunde_email}` : ''}
              </div>
              {e.art === 'annahme' && e.angebot_belegnummer && (
                <div className="ui-table-sub">Angebot {e.angebot_belegnummer} · {eur(e.angebot_betrag_brutto)} brutto · angenommen {fmtZeit(e.angenommen_am)}</div>
              )}
              {e.abgebrochen_am && <div><Tag tone="warn">Vorgang ist abgebrochen</Tag></div>}
              {e.nachricht && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', borderLeft: '3px solid var(--r)', padding: '8px 12px', background: 'var(--bg2)', borderRadius: '0 8px 8px 0', marginTop: 4 }}>{e.nachricht}</div>}
              <MailHinweis e={e} />
            </div>
            <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', justifyContent: 'flex-end' }}>
              <Ziel e={e} />
              <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => setze(e, 'erledigt', `${titel(e)} erledigt.`)}>
                {busy === e.id ? 'Bitte warten…' : 'Erledigt'}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setze(e, 'abgelehnt', `${titel(e)} abgelehnt.`)}
                title={e.vorgang_id ? 'Nur der Eingang – den Vorgang bitte im Vorgang abbrechen' : undefined}>Abgelehnt</button>
            </div>
          </Panel>
        ))}

      {daten.bearbeitet.length > 0 && (
        <Panel>
          <button type="button" className="ui-klapp" aria-expanded={zeigeBearbeitet} onClick={() => setZeigeBearbeitet(v => !v)}>
            <span aria-hidden="true">{zeigeBearbeitet ? '▾' : '▸'}</span> Bearbeitet (letzte 30 Tage): {daten.bearbeitet.length}
          </button>
          {zeigeBearbeitet && (
            <table className="ui-table" style={{ borderTop: '1px solid var(--border)' }}>
              <tbody>
                {daten.bearbeitet.map(e => (
                  <tr key={e.id}>
                    <td>{titel(e)} · {e.kunde_name || '–'}<div className="ui-table-sub">{STATUS[e.status]} {fmtZeit(e.erledigt_am)}{e.erledigt_von_name ? ` von ${e.erledigt_von_name}` : ''}</div></td>
                    <td className="r"><button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => setze(e, 'zurueckholen', `${titel(e)} ist wieder neu.`)}>Zurückholen</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </div>
  );
}
