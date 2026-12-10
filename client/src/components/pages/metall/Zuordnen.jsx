import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
// „Belege zuordnen“ (#370): Belege, die der Sync nicht sicher zuordnen konnte.
// Vorschlag bestaetigen, anderen Vorgang waehlen, neuen Vorgang anlegen oder „Kein Maschinenbau-Auftrag“.

const fmt = d => d ? new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const eur = x => x == null ? '' : Number(x).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const STATUS = { draft: 'Entwurf', open: 'offen', accepted: 'angenommen', rejected: 'abgelehnt', voided: 'storniert', paid: 'bezahlt', paidoff: 'bezahlt', overdue: 'überfällig' };
const leer = text => <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{text}</p>;

// Sidebar-Zaehler neu laden lassen
const meldeAenderung = () => window.dispatchEvent(new Event('metall-zuordnen-geaendert'));

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Fehler');
  return data;
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(json);

export default function Zuordnen() {
  const [daten, setDaten] = useState({ offen: [], doppelt: [], ignoriert: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(null);       // Beleg-ID waehrend einer Aktion
  const [offen, setOffen] = useState(null);     // { id, modus: 'anderer' | 'neu' }
  const [vorgaenge, setVorgaenge] = useState([]);
  const [wahl, setWahl] = useState('');
  const [neu, setNeu] = useState({ bezeichnung: '', kunden_bestellnr: '' });
  const [zeigeIgnoriert, setZeigeIgnoriert] = useState(false);

  const melde = text => { setSuccess(text); setTimeout(() => setSuccess(''), 6000); };

  const load = async () => {
    try {
      setLoading(true);
      setDaten(await json(await fetch('/api/metallarbeiten/zuordnen')));
    } catch (e) { setError(`Laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const tue = async (b, fn, text) => {
    setBusy(b.id); setError(''); setSuccess('');
    try {
      const r = await fn();
      melde(text(r));
      setOffen(null);
      await load();
      meldeAenderung();
    } catch (e) { setError(e.message); }
    finally { setBusy(null); }
  };

  const oeffne = async (b, modus) => {
    if (offen?.id === b.id && offen.modus === modus) { setOffen(null); return; }
    setOffen({ id: b.id, modus }); setWahl(''); setError('');
    if (modus === 'anderer') {
      setVorgaenge([]);
      try { setVorgaenge((await json(await fetch(`/api/metallarbeiten/vorgaenge/auswahl?kunde_id=${b.kunde_id}`))).vorgaenge); }
      catch (e) { setError(e.message); }
    } else {
      setNeu({ bezeichnung: '', kunden_bestellnr: '' });
    }
  };

  const zuordnen = (b, vorgangId, nr) => tue(b,
    () => post(`/api/metallarbeiten/zuordnen/${b.id}/zuordnen`, { vorgang_id: vorgangId }),
    () => `${b.belegnummer || 'Beleg'} wurde ${nr} zugeordnet.`);

  const neuerVorgang = b => {
    if (!neu.bezeichnung.trim()) { setError('Bitte eine Bezeichnung für den neuen Vorgang eingeben'); return; }
    tue(b, () => post(`/api/metallarbeiten/zuordnen/${b.id}/neuer-vorgang`, neu),
      r => `Vorgang ${r.vorgangsnummer} angelegt, ${b.belegnummer || 'Beleg'} zugeordnet.`);
  };

  const ignorieren = b => tue(b, () => post(`/api/metallarbeiten/zuordnen/${b.id}/ignorieren`),
    () => `${b.belegnummer || 'Beleg'} als „Kein Maschinenbau-Auftrag“ markiert.`);

  const zurueckholen = b => tue(b, () => post(`/api/metallarbeiten/zuordnen/${b.id}/zurueckholen`),
    () => `${b.belegnummer || 'Beleg'} ist wieder im Eingang.`);

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 980 }}>
      <Seitenkopf titel="Belege zuordnen" text="Maschinenbau: Belege aus Lexware, die der Abgleich nicht sicher einem Vorgang zuordnen konnte.">
        <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>Neu laden</button>
      </Seitenkopf>

      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}

      {daten.doppelt.length > 0 && (
        <Panel title="Doppelte AB prüfen" actions={<Tag tone="warn">{daten.doppelt.length}</Tag>}>
          <div className="ui-panel-body" style={{ display: 'grid', gap: 6, fontSize: 15, color: 'var(--text1)' }}>
            {daten.doppelt.map(d => (
              <div key={d.id}><b>{d.vorgangsnummer}</b> · {d.kunde_name} · {d.bezeichnung} · {d.anzahl} ABs: {d.abs}</div>
            ))}
            <p className="ui-hint">Eine davon in Lexware stornieren oder archivieren; stornierte und archivierte ABs zählen nicht.</p>
          </div>
        </Panel>
      )}

      {loading ? <Laedt text="Lade Belege…" />
        : daten.offen.length === 0 ? <Panel>{leer('Alles zugeordnet.')}</Panel>
        : daten.offen.map(b => {
          const auf = offen?.id === b.id ? offen.modus : null;
          const gesperrt = busy !== null;
          return (
            <Panel key={b.id}>
              <div className="ui-panel-body" style={{ display: 'grid', gap: 4, fontSize: 15, color: 'var(--text1)' }}>
                <div className="ui-aktionen" style={{ gap: 8 }}>
                  <Tag>{b.art}</Tag>
                  <b>{b.belegnummer || '(Entwurf)'} · {b.kunde_name || 'unbekannter Kunde'}</b>
                </div>
                <div className="ui-table-sub" style={{ overflowWrap: 'anywhere' }}>
                  {fmt(b.belegdatum)}{b.betrag_netto != null ? ` · ${eur(b.betrag_netto)} netto` : ''} · {STATUS[b.belegstatus] || b.belegstatus}
                  {b.archiviert ? ' · archiviert' : ''}{b.aus_angebot_nr ? ` · aus ${b.aus_angebot_nr}` : ''}
                </div>
                {b.einleitung_zeile && <div className="ui-table-sub" style={{ overflowWrap: 'anywhere' }}>„{b.einleitung_zeile}“</div>}
                <div style={{ fontSize: 14, marginTop: 2, color: b.vorschlag_nr ? 'var(--ok-fg)' : 'var(--text2)' }}>
                  {b.vorschlag_nr ? <>Vorschlag: <b>{b.vorschlag_nr}</b> {b.vorschlag_bez ? `· ${b.vorschlag_bez} ` : ''}({b.grund})</> : <>Kein Vorschlag: {b.grund}</>}
                </div>
              </div>

              <div className="ui-aktionen" style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', justifyContent: 'flex-end' }}>
                {b.vorschlag_nr && (
                  <button type="button" className="btn btn-primary" disabled={gesperrt} onClick={() => zuordnen(b, b.vorschlag_id, b.vorschlag_nr)}>
                    {busy === b.id ? 'Wird zugeordnet…' : `Zu ${b.vorschlag_nr}`}
                  </button>
                )}
                <button type="button" className="btn btn-secondary" aria-expanded={auf === 'anderer'} disabled={gesperrt || !b.kunde_id} onClick={() => oeffne(b, 'anderer')}>Anderer Vorgang</button>
                <button type="button" className="btn btn-secondary" aria-expanded={auf === 'neu'} disabled={gesperrt || !b.kunde_id} onClick={() => oeffne(b, 'neu')}>Neuer Vorgang</button>
                <button type="button" className="btn btn-ghost" disabled={gesperrt} onClick={() => ignorieren(b)}>Kein Maschinenbau-Auftrag</button>
              </div>

              {auf === 'anderer' && (
                <div className="ui-aktionen ui-form" style={{ display: 'flex', padding: '12px 14px', borderTop: '1px solid var(--border)', background: 'var(--bg2)', borderRadius: '0 0 var(--radius-card) var(--radius-card)' }}>
                  <select className="form-select" aria-label="Vorgang des Kunden" style={{ flex: '1 1 240px', width: 'auto' }} value={wahl} onChange={e => setWahl(e.target.value)}>
                    <option value="">{vorgaenge.length ? '– Vorgang des Kunden wählen –' : 'Keine offenen Vorgänge für diesen Kunden'}</option>
                    {vorgaenge.map(v => <option key={v.id} value={v.id}>{v.vorgangsnummer} · {v.bezeichnung}</option>)}
                  </select>
                  <button type="button" className="btn btn-primary" disabled={!wahl || gesperrt}
                    onClick={() => zuordnen(b, Number(wahl), vorgaenge.find(v => String(v.id) === wahl)?.vorgangsnummer)}>Zuordnen</button>
                </div>
              )}
              {auf === 'neu' && (
                <div className="ui-aktionen ui-form" style={{ display: 'flex', padding: '12px 14px', borderTop: '1px solid var(--border)', background: 'var(--bg2)', borderRadius: '0 0 var(--radius-card) var(--radius-card)' }}>
                  <input className="form-input" aria-label="Bezeichnung" style={{ flex: '2 1 240px', width: 'auto' }} placeholder="Bezeichnung, z. B. Geländer Terrasse" maxLength={255} value={neu.bezeichnung}
                    onChange={e => setNeu(n => ({ ...n, bezeichnung: e.target.value }))} />
                  <input className="form-input" aria-label="Bestellnummer" style={{ flex: '1 1 160px', width: 'auto' }} placeholder="Bestellnr. (optional)" maxLength={100} value={neu.kunden_bestellnr}
                    onChange={e => setNeu(n => ({ ...n, kunden_bestellnr: e.target.value }))} />
                  <button type="button" className="btn btn-primary" disabled={gesperrt} onClick={() => neuerVorgang(b)}>Anlegen und zuordnen</button>
                </div>
              )}
            </Panel>
          );
        })}

      {daten.ignoriert.length > 0 && (
        <Panel>
          <button type="button" className="ui-klapp" aria-expanded={zeigeIgnoriert} onClick={() => setZeigeIgnoriert(v => !v)}>
            <span aria-hidden="true">{zeigeIgnoriert ? '▾' : '▸'}</span> Als „Kein Maschinenbau-Auftrag“ markiert (letzte 30 Tage): {daten.ignoriert.length}
          </button>
          {zeigeIgnoriert && (
            <table className="ui-table" style={{ borderTop: '1px solid var(--border)' }}>
              <tbody>
                {daten.ignoriert.map(b => (
                  <tr key={b.id}>
                    <td>{b.art} {b.belegnummer || '(Entwurf)'} · {b.kunde_name || '–'}<div className="ui-table-sub">{fmt(b.belegdatum)}</div></td>
                    <td className="r"><button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => zurueckholen(b)}>Zurückholen</button></td>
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
