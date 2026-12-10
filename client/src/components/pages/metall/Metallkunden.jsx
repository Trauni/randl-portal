import { useState, useEffect } from 'react';
import { Panel, Tag } from '../../ui';
import { Seitenkopf, Meldung, Laedt } from '../content/bausteine';

// Aussehen: Bausteine des neuen Looks (#609), Abläufe unverändert.
// Metallkunden (#369): Merker (#366) und Portalzugang. Konten liegen in der gas-db
// (ein Konto pro KdNr, Metall als Freigabe), das Portal spricht sie ueber die Gas-Shop-Admin-API an.
// Gaskunden erscheinen hier nur, wenn sie den Merker haben – sonst nur ueber die Suche.

const ZUGANG = {
  keiner: ['mute', 'Kein Zugang'],
  erstlogin: ['warn', 'Erstanmeldung offen'],
  aktiv: ['ok', 'Aktiv'],
  gesperrt: ['err', 'Gesperrt'],
};
const leer = text => <p style={{ margin: 0, padding: 24, fontSize: 15, color: 'var(--text2)' }}>{text}</p>;
const Bereiche = ({ gas, mb }) => <span className="ui-aktionen" style={{ gap: 4 }}>{gas && <Tag>Gas</Tag>}{mb && <Tag tone="err">MB</Tag>}</span>;

async function json(r) {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ? `${data.error}: ${data.detail}` : (data.error || 'Fehler'));
  return data;
}
const post = (url, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(json);

export default function Metallkunden() {
  const [daten, setDaten] = useState({ kunden: [], konto_fehler: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(null);
  const [q, setQ] = useState('');
  const [treffer, setTreffer] = useState(null);
  const [suche, setSuche] = useState(false);

  const melde = t => { setSuccess(t); setTimeout(() => setSuccess(''), 7000); };
  const load = async () => {
    try { setDaten(await json(await fetch('/api/metallarbeiten/kunden'))); }
    catch (e) { setError(`Laden fehlgeschlagen: ${e.message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const tu = async (key, fn, text) => {
    setBusy(key); setError(''); setSuccess('');
    try { const r = await fn(); await load(); if (text) melde(typeof text === 'function' ? text(r) : text); }
    catch (e) { setError(e.message); }
    finally { setBusy(null); }
  };

  // Kundenmails (#377): Fertigung begonnen/fertig, neue Fotos – pro Metallkunde abschaltbar
  const mails = k => tu(`k-${k.id}`, async () => json(await fetch(`/api/metallarbeiten/kunden/${k.id}/kundenmails`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ an: !k.kundenmails }),
  })), `Kundenmails für ${k.name} ${k.kundenmails ? 'aus' : 'an'}.`);

  const suchen = async e => {
    e?.preventDefault();
    if (q.trim().length < 2) { setError('Bitte mindestens 2 Zeichen eingeben'); return; }
    setSuche(true); setError('');
    try { setTreffer(await json(await fetch(`/api/metallarbeiten/kunden/suche?q=${encodeURIComponent(q.trim())}`))); }
    catch (err) { setError(err.message); setTreffer(null); }
    finally { setSuche(false); }
  };

  const markieren = t => tu(`m-${t.lexware_kontakt_id}`, async () => {
    const r = await json(await fetch('/api/metallarbeiten/kunden', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lexware_kontakt_id: t.lexware_kontakt_id }),
    }));
    setTreffer(list => list && list.map(x => x.lexware_kontakt_id === t.lexware_kontakt_id ? { ...x, ist_metallkunde: true } : x));
    return r;
  }, r => r.notiz_status === 'fehler' ? `${t.name} ist MB-Kunde – die Lexware-Notiz konnte nicht geschrieben werden: ${r.notiz_fehler}` : `${t.name} ist jetzt MB-Kunde.`);

  const basis = k => `/api/metallarbeiten/kunden/${k.id}`;
  const zugang = k => tu(`z-${k.id}`, () => post(`${basis(k)}/zugang`), `Zugang für ${k.name} angelegt – jetzt den Zugangsbrief drucken.`);
  const sperren = k => {
    if (!window.confirm(`Maschinenbau-Zugang für ${k.name} sperren?\n\nGas-Bestellungen sind davon nicht betroffen.`)) return;
    tu(`s-${k.id}`, () => post(`${basis(k)}/sperren`), `Maschinenbau-Zugang für ${k.name} gesperrt.`);
  };
  const entsperren = k => tu(`e-${k.id}`, () => post(`${basis(k)}/entsperren`), `Maschinenbau-Zugang für ${k.name} wieder offen.`);
  const reset = k => {
    if (!window.confirm(`${k.name} einen Link für ein neues Passwort per E-Mail schicken?\n\nDas bisherige Passwort gilt weiter, bis der Kunde ein neues festlegt (gilt auch für Gas).`)) return;
    tu(`r-${k.id}`, () => post(`${basis(k)}/reset-mail`), r => `Link für ein neues Passwort an ${r.gesendet_an} geschickt (${r.gueltig_stunden} Stunden gültig).`);
  };
  const entfernen = k => {
    if (!window.confirm(`${k.name} nicht mehr als MB-Kunde führen?\n\n„METALL“ bleibt in der Lexware-Notiz stehen, ein Portalzugang bleibt bestehen.`)) return;
    tu(`x-${k.id}`, () => post(basis(k), 'DELETE'), `${k.name} ist kein MB-Kunde mehr.`);
  };
  const notiz = k => tu(`n-${k.id}`, () => post(`${basis(k)}/notiz`), 'Notiz neu geschrieben.');

  const kunden = daten.kunden;

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 1280 }}>
      <Seitenkopf titel="MB-Kunden" text="Lexware-Kunden mit Merker „Maschinenbau“ (in Lexware: METALL) und ihr Zugang zum Kundenportal. Gaskunden bleiben unter Gashandel; Kunden mit beiden Bereichen haben ein gemeinsames Konto." />

      {error && <Meldung msg={{ ok: false, text: error }} />}
      {success && <Meldung msg={{ ok: true, text: success }} />}
      {daten.konto_fehler && <Meldung msg={{ ok: false, text: `Portalzugänge gerade nicht abrufbar (Gas-Shop): ${daten.konto_fehler}` }} />}
      <p className="ui-hint">Die Anmeldung für MB-Kunden wird mit dem Kundenbereich freigeschaltet. Zugangsbriefe erst danach verschicken.</p>

      <Panel title="Lexware-Kunde suchen">
        <form className="ui-panel-body ui-aktionen ui-form" style={{ display: 'flex' }} onSubmit={suchen}>
          <input className="form-input" style={{ flex: '1 1 260px', width: 'auto' }} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Name oder Kundennummer …" aria-label="Lexware-Kunde suchen" />
          <button className="btn btn-secondary" disabled={suche}>{suche ? 'Suche…' : 'Suchen'}</button>
        </form>
        {treffer && (treffer.length === 0 ? <div style={{ borderTop: '1px solid var(--border)' }}>{leer('Kein Lexware-Kunde gefunden.')}</div> : (
          <div style={{ overflowX: 'auto', borderTop: '1px solid var(--border)' }}>
            <table className="ui-table">
              <tbody>
                {treffer.map(t => (
                  <tr key={t.lexware_kontakt_id}>
                    <td style={{ width: 90 }}>{t.kdnr || '–'}</td>
                    <td><b>{t.name}</b></td>
                    <td><Bereiche gas={t.gaskunde} mb={t.ist_metallkunde} /></td>
                    <td className="r">
                      {t.ist_metallkunde ? <span className="ui-table-sub">schon MB-Kunde</span>
                        : <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => markieren(t)}>
                          {busy === `m-${t.lexware_kontakt_id}` ? '…' : 'Als MB-Kunde führen'}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Panel>

      {loading ? <Laedt text="Lade MB-Kunden…" /> : (
        <Panel title={`MB-Kunden${kunden.length ? ` · ${kunden.length}` : ''}`}>
          {kunden.length === 0 ? leer('Noch keine MB-Kunden – oben einen Lexware-Kunden suchen und als MB-Kunde führen.') : (
            <div style={{ overflowX: 'auto' }}>
              <table className="ui-table" style={{ minWidth: 900 }}>
                <thead><tr><th>KdNr</th><th>Kunde</th><th>Bereiche</th><th>Portalzugang</th><th className="r">Laufend</th><th /></tr></thead>
                <tbody>
                  {kunden.map(k => {
                    const z = k.konto;
                    const [ton, text] = z ? ZUGANG[z.status] || ['mute', z.status] : ['mute', 'unbekannt'];
                    const b = key => busy === `${key}-${k.id}`;
                    return (
                      <tr key={k.id}>
                        <td>{k.kdnr || '–'}</td>
                        <td>
                          <b style={{ overflowWrap: 'anywhere' }}>{k.name}</b>
                          {k.notiz_status === 'fehler' && <div className="ui-table-sub" style={{ color: 'var(--warn-fg)' }}>Lexware-Notiz fehlt · <button type="button" className="ui-link" onClick={() => notiz(k)} disabled={!!busy}>erneut schreiben</button></div>}
                          {k.belege_offen > 0 && <div className="ui-table-sub">{k.belege_offen} Beleg{k.belege_offen === 1 ? '' : 'e'} zuzuordnen</div>}
                        </td>
                        <td><Bereiche gas={z?.gas} mb /></td>
                        <td>
                          <Tag tone={ton}>{text}</Tag>
                          {z?.status === 'aktiv' && z.erster_login_am && <div className="ui-table-sub">seit {new Date(z.erster_login_am).toLocaleDateString('de-DE')}</div>}
                          {z && z.status !== 'keiner' && !z.email && <div className="ui-table-sub" style={{ color: 'var(--warn-fg)' }}>keine E-Mail</div>}
                          {z && ['erstlogin', 'aktiv'].includes(z.status) && (
                            <label className="ui-check" style={{ fontSize: 13, marginTop: 4 }} title="Mails bei Fertigung und neuen Fotos (nur mit Link)">
                              <input type="checkbox" style={{ width: 16, height: 16 }} checked={!!k.kundenmails} disabled={!!busy} onChange={() => mails(k)} /> Kundenmails
                            </label>
                          )}
                        </td>
                        <td className="r">{k.vorgaenge_laufend}</td>
                        <td>
                          <span className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end' }}>
                            {z?.status === 'keiner' && <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => zugang(k)}>{b('z') ? '…' : 'Zugang anlegen'}</button>}
                            {z && ['erstlogin', 'aktiv'].includes(z.status) && <a className="btn btn-secondary btn-sm" href={`${basis(k)}/zugangsbrief.pdf`} target="_blank" rel="noopener">Zugangsbrief (PDF)</a>}
                            {z?.status === 'aktiv' && <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || !z.email} title={z.email ? '' : 'Keine E-Mail-Adresse – Zugangsbrief nutzen'} onClick={() => reset(k)}>{b('r') ? '…' : 'Zugang zurücksetzen'}</button>}
                            {z && ['erstlogin', 'aktiv'].includes(z.status) && <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => sperren(k)}>{b('s') ? '…' : 'Sperren'}</button>}
                            {z?.status === 'gesperrt' && <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => entsperren(k)}>{b('e') ? '…' : 'Entsperren'}</button>}
                            <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} title="Nicht mehr als MB-Kunde führen" aria-label={`${k.name} nicht mehr als MB-Kunde führen`} onClick={() => entfernen(k)}>✕</button>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
