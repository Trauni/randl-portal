import { useState, useEffect, useCallback } from 'react';
import { Panel, Tag } from '../../ui';
import { Meldung, Laedt } from '../content/bausteine';

// #261 Push SER: Lexware-Preise der ausgewählten RG-Artikel per STMUPD-Datei an SER senden.
// Alle übrigen Felder kommen unverändert aus dem gespeicherten SER-Produktstamm (#260).
// Ablauf: Vorschau (alt → neu je Artikel, Datei ansehen) → Bestätigen → Upload nach /Eingang.

const fmtCt = v => v == null ? '—' : (v / 100).toLocaleString('de-DE', { minimumFractionDigits:2, maximumFractionDigits:2 }) + ' €';
const STATUS = {
  ok:    ['zu senden', 'ok'],
  same:  ['unverändert', 'mute'],
  skip:  ['übersprungen', 'warn'],
  error: ['Fehler', 'err'],
};
const rank = { error: 0, ok: 1, skip: 2, same: 3 };

export default function SerPush({ articleIds, onClose }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showXml, setShowXml] = useState(false);
  const [done, setDone] = useState(null);

  const preview = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/finance/price-tool/ser-push/preview', {
        method:'POST', headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ articleIds }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || 'Fehler ' + r.status);
      setPlan(d);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }, [articleIds]);

  useEffect(() => { preview(); }, [preview]);

  const send = async () => {
    const s = plan.summary;
    const text = `${s.send} Preis${s.send === 1 ? '' : 'e'} an SER senden?\n\n` +
      `Die STMUPD-Datei geht per SFTP in den SER-Eingang. SER übernimmt die Preise; ` +
      `alle übrigen Felder bleiben wie im eingelesenen Export.` +
      (plan.lastImport?.stale ? `\n\nACHTUNG: Der SER-Export ist ${plan.lastImport.ageDays} Tage alt.` : '');
    if (!window.confirm(text)) return;

    setBusy(true); setError('');
    try {
      const r = await fetch('/api/finance/price-tool/ser-push', {
        method:'POST', headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ articleIds, confirm: true, signature: plan.signature }),
      });
      const d = await r.json();
      if (r.status === 409 && d.preview) { setPlan(d.preview); throw new Error(d.error); }
      if (!r.ok || d.error) throw new Error(d.error || 'Fehler ' + r.status);
      setDone(d);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const rows = plan ? [...plan.rows].sort((a, b) => rank[a.status] - rank[b.status] || a.articleNumber.localeCompare(b.articleNumber)) : [];

  return (
    <Panel title={`Push SER · ${articleIds.length} Artikel ausgewählt`}
      actions={<button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>✕ Schließen</button>}>
      <div className="ui-panel-body" style={{ display:'grid', gap:14 }}>
        {error && <Meldung msg={{ ok:false, text:'✗ ' + error }}/>}
        {!plan && busy && <Laedt text="Lade Vorschau…"/>}

        {done && (
          <div className="ui-meldung ui-meldung--ok" role="status">
            ✓ {done.sent.length} Preis{done.sent.length === 1 ? '' : 'e'} an SER übermittelt: {done.filename}
            <div style={{ fontWeight:400, marginTop:4 }}>SER verarbeitet die Datei aus dem Eingang; bitte in SER stichprobenartig prüfen.</div>
          </div>
        )}

        {plan && !done && (
          <>
            <div style={{ fontSize:15, color:'var(--text2)' }}>
              <b style={{ color:'var(--text1)' }}>{plan.summary.send}</b> zu senden · {plan.summary.same} unverändert
              {plan.summary.skipped > 0 && <> · {plan.summary.skipped} übersprungen</>}
              {plan.summary.errors > 0 && <> · <span style={{ color:'var(--red2)' }}>{plan.summary.errors} mit Fehler</span></>}
              {plan.cachedAt && <> · Lexware-Stand {new Date(plan.cachedAt).toLocaleTimeString('de-DE', { hour:'2-digit', minute:'2-digit' })}</>}
              {plan.lastImport && (
                <> · SER-Export vom {new Date(plan.lastImport.importedAt).toLocaleDateString('de-DE')}
                  {plan.lastImport.stale && <span style={{ color:'var(--red2)', fontWeight:600 }}> ({plan.lastImport.ageDays} Tage alt)</span>}</>
              )}
            </div>

            <div style={{ overflowX:'auto', border:'1px solid var(--border)', borderRadius:8 }}>
              <table className="ui-table" style={{ minWidth:640 }}>
                <thead><tr><th>Artikel</th><th className="r">SER bisher</th><th className="r">Neu (Lexware)</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b><div className="ui-table-sub">{r.articleNumber}</div></td>
                      <td className="r">{fmtCt(r.oldCents)}</td>
                      <td className="r" style={{ fontWeight: r.status === 'ok' ? 700 : 400 }}>{fmtCt(r.newCents)}</td>
                      <td><Tag tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Tag>{r.reason && <span className="ui-table-sub"> {r.reason}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ui-aktionen">
              <button type="button" className="btn btn-secondary" onClick={preview} disabled={busy}>↻ Neu berechnen</button>
              {plan.xmlString && <button type="button" className="btn btn-secondary" onClick={() => setShowXml(v => !v)}>{showXml ? 'Datei ausblenden' : 'Datei ansehen'}</button>}
              <button type="button" className="btn btn-primary" onClick={send} disabled={busy || plan.summary.send === 0}>
                {busy ? 'Sende…' : `An SER senden (${plan.summary.send})`}
              </button>
            </div>

            {showXml && plan.xmlString && <pre className="ui-ausgabe" style={{ whiteSpace:'pre' }}>{plan.xmlString}</pre>}
          </>
        )}
      </div>
    </Panel>
  );
}
