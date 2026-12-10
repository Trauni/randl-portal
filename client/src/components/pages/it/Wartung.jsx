// IT → Wartung (#677): Aufräumen, Sicherungen, Zertifikate und Updates auf einer Seite (früher „Cleanup“ und „Wartung“).
import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Panel, Tag } from '../../ui';
import { Meldung, Laedt } from '../content/bausteine';
import { useAuth } from '../../../context/AuthContext';
import { fmtBytes, fmtZeit, fmtTag, vorStunden, holen } from './itHilfen';

const SCHRITTE = {
  bak_files:         '.bak-Dateien',
  docker_containers: 'Docker: gestoppte Container',
  docker_images:     'Docker: ungenutzte Images',
  docker_volumes:    'Docker: ungenutzte Volumes',
  tmp_cleanup:       'Alte Dateien in /tmp',
  pm2_logs:          'PM2-Protokolle',
};

// Cron mit Sekunden (Watchtower): "0 15 10 * * *" -> "täglich 10:15 Uhr"
function fmtZeitplan(wt) {
  if (wt.zeitplan) {
    const p = wt.zeitplan.trim().split(/\s+/);
    if (p.length === 6 && p.slice(3).every(x => x === '*') && /^\d+$/.test(p[1]) && /^\d+$/.test(p[2])) {
      return `täglich ${p[2].padStart(2, '0')}:${p[1].padStart(2, '0')} Uhr (UTC des Containers)`;
    }
    return wt.zeitplan;
  }
  if (wt.intervall_s) return `alle ${Math.round(wt.intervall_s / 60)} Minuten`;
  return 'Standard (alle 24 h)';
}

function Aufraeumen({ ergebnis, logs, onFertig }) {
  const { user } = useAuth();
  const darf = (user?.groups || []).some(g => ['Geschäftsführung', 'Backoffice'].includes(g));
  const [laeuft, setLaeuft] = useState(false);
  const [msg, setMsg] = useState(null);
  const [ausgabe, setAusgabe] = useState('');

  const starten = async () => {
    if (!window.confirm('Server jetzt aufräumen?\n\nEntfernt .bak-Dateien, ungenutzte Docker-Images, -Container und -Volumes, alte Dateien in /tmp und PM2-Protokolle.\n\nDas dauert bis zu zwei Minuten.')) return;
    setLaeuft(true); setMsg(null); setAusgabe('');
    try {
      const d = await holen('/api/it/cleanup/run', { method: 'POST' });
      setAusgabe(d.output || '');
      setMsg({ ok: true, text: d.total_freed_bytes != null ? `Fertig: ${fmtBytes(d.total_freed_bytes)} frei gemacht.` : 'Fertig.' });
      onFertig();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setLaeuft(false); }
  };

  return (
    <Panel title="Aufräumen" actions={darf && (
      <button type="button" className="btn btn-primary btn-sm" disabled={laeuft} onClick={starten}>{laeuft ? 'Räumt auf…' : 'Jetzt aufräumen'}</button>
    )}>
      {!ergebnis ? <p className="ui-hint" style={{ padding: 16 }}>Bisher gibt es kein Ergebnis eines Laufs.</p> : (
        <table className="ui-table">
          <thead><tr><th>Schritt</th><th>Letzter Lauf ({fmtZeit(ergebnis.timestamp)})</th><th className="r">Frei gemacht</th></tr></thead>
          <tbody>
            {(ergebnis.steps || []).map((s, i) => (
              <tr key={i}>
                <td><b>{SCHRITTE[s.name] || s.name}</b></td>
                <td style={{ wordBreak: 'break-word' }}>{s.detail || '–'}</td>
                <td className="r">{s.freed_bytes > 0 ? fmtBytes(s.freed_bytes) : '–'}</td>
              </tr>
            ))}
            <tr><td><b>Zusammen</b></td><td /><td className="r"><b>{fmtBytes(ergebnis.total_freed_bytes)}</b></td></tr>
          </tbody>
        </table>
      )}
      {!darf && <p className="ui-hint" style={{ padding: '10px 16px' }}>Starten dürfen nur Geschäftsführung und Backoffice.</p>}
      <div aria-live="polite">
        {laeuft && <p className="ui-hint" style={{ padding: '10px 16px' }}>Läuft, bitte die Seite offen lassen…</p>}
        <Meldung msg={msg} style={{ margin: '10px 16px' }} />
      </div>
      {ausgabe && <div style={{ padding: '0 16px 16px' }}><pre className="ui-ausgabe">{ausgabe}</pre></div>}
      {logs?.length > 0 && (
        <table className="ui-table">
          <thead><tr><th>Größte Docker-Protokolle</th><th className="r">Größe</th></tr></thead>
          <tbody>
            {logs.map(l => (
              <tr key={l.container}>
                <td>{l.container}</td>
                <td className="r">{l.size_bytes > 104857600 ? <Tag tone="warn">{fmtBytes(l.size_bytes)}</Tag> : fmtBytes(l.size_bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Watchtower({ wt }) {
  if (!wt) return null;
  return (
    <Panel title="Automatische Updates (Watchtower)">
      {!wt.vorhanden ? <p className="ui-hint" style={{ padding: 16 }}>Kein Container „watchtower“ gefunden.</p> : (
        <>
          <table className="ui-table">
            <tbody>
              <tr><td><b>Zustand</b></td><td>{fmtZeitplan(wt)}</td><td className="r"><Tag tone={wt.laeuft ? 'ok' : 'err'}>{wt.laeuft ? 'läuft' : 'gestoppt'}</Tag></td></tr>
              <tr><td><b>Modus</b></td><td colSpan={2}>{wt.nur_melden ? 'meldet nur, installiert nichts' : 'installiert automatisch'} · ausgenommen sind Container mit dem Label enable=false</td></tr>
            </tbody>
          </table>
          <table className="ui-table">
            <thead><tr><th>Letzte Läufe</th><th className="r">Geprüft</th><th className="r">Aktualisiert</th><th className="r">Ergebnis</th></tr></thead>
            <tbody>
              {wt.laeufe.length === 0 && <tr><td colSpan={4}>Keine Läufe in den letzten 30 Tagen im Protokoll.</td></tr>}
              {wt.laeufe.map((l, i) => (
                <tr key={i}>
                  <td>{fmtZeit(l.time)}</td><td className="r">{l.gescannt}</td><td className="r">{l.aktualisiert}</td>
                  <td className="r"><Tag tone={l.fehler ? 'err' : 'ok'}>{l.fehler ? `${l.fehler} Fehler` : 'ok'}</Tag></td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="ui-table">
            <thead><tr><th>{wt.nur_melden ? 'Gefunden, nicht installiert (30 Tage)' : 'Automatisch aktualisiert (30 Tage)'}</th><th className="r">Wann</th></tr></thead>
            <tbody>
              {wt.updates.length === 0 && <tr><td colSpan={2}>Keine Updates im Zeitraum.</td></tr>}
              {wt.updates.map((u, i) => <tr key={i}><td>{u.image}</td><td className="r">{fmtZeit(u.time)}</td></tr>)}
            </tbody>
          </table>
          {wt.fehler.length > 0 && (
            <div style={{ padding: '0 16px 14px' }}>
              {wt.fehler.map((f, i) => <Meldung key={i} msg={{ ok: false, text: `${fmtZeit(f.time)}: ${f.msg}` }} style={{ marginTop: 8 }} />)}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

export default function Wartung() {
  const [d, setD] = useState(null);
  const [fehler, setFehler] = useState('');
  const [laedt, setLaedt] = useState(true);

  const laden = useCallback(async () => {
    setLaedt(true); setFehler('');
    try { setD(await holen('/api/it/maintenance/status')); }
    catch (e) { setFehler(e.message); }
    finally { setLaedt(false); }
  }, []);
  useEffect(() => { laden(); }, [laden]);

  if (!d) return fehler ? <Meldung msg={{ ok: false, text: fehler }} /> : <Laedt text="Prüfe Sicherungen, Zertifikate und Updates…" />;

  const sich = d.sicherungen || [];
  const sichOk = sich.filter(s => s.file && !s.warn).length;
  const zert = d.certificates[0];
  const baldAb = d.certificates.filter(c => c.warn).length;
  const lauf = d.aufraeumen?.timestamp;
  const tage = lauf ? Math.max(0, Math.round((Date.now() - Date.parse(lauf)) / 86400000)) : null;
  const u = d.container_updates;
  const mitUpdate = u ? [...new Set([...u.neues_image, ...u.neue_version.map(v => v.name)])] : [];
  const pakete = d.server_pakete;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span className="ui-hint" style={{ marginRight: 'auto' }} aria-live="polite">{laedt ? 'Prüfe…' : `Stand ${fmtZeit(d.timestamp)}`}</span>
        <button type="button" className="btn btn-secondary" disabled={laedt} onClick={laden}>Neu prüfen</button>
      </div>
      {fehler && <Meldung msg={{ ok: false, text: fehler }} />}

      <Panel>
        <div className="ui-kz-leiste">
          <div className="ui-kz ui-kz--gross"><span>Speicher</span><b className={d.disk?.used_pct >= 85 ? 'is-warn' : undefined}>{d.disk ? `${d.disk.used_pct} %` : '–'}</b>
            <span>{d.disk ? `${d.disk.available} von ${d.disk.total} frei` : 'nicht verfügbar'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Sicherungen</span><b className={sichOk < sich.length ? 'is-warn' : undefined}>{sichOk} / {sich.length}</b>
            <span>{sichOk < sich.length ? 'mindestens eine fehlt oder ist zu alt' : 'alle vorhanden und aktuell'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Zertifikate</span><b className={zert?.warn ? 'is-warn' : undefined}>{zert ? `${zert.days_left} Tage` : '–'}</b>
            <span>{d.certificates.length} geprüft, {baldAb ? `${baldAb} ${baldAb === 1 ? 'läuft' : 'laufen'} bald ab` : 'keines läuft bald ab'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Aufräumen</span><b>{tage === null ? '–' : tage === 0 ? 'Heute' : `${tage} ${tage === 1 ? 'Tag' : 'Tage'}`}</b>
            <span>{d.aufraeumen ? `seit dem letzten Lauf · ${fmtBytes(d.aufraeumen.total_freed_bytes)} frei gemacht` : 'noch nie gelaufen'}</span></div>
        </div>
      </Panel>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '3 1 480px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Aufraeumen ergebnis={d.aufraeumen} logs={d.docker_log_sizes} onFertig={laden} />
          <Watchtower wt={d.watchtower} />
        </div>

        <div style={{ flex: '2 1 340px', minWidth: 0, display: 'grid', gap: 16 }}>
          <Panel title="Sicherungen">
            <table className="ui-table">
              <tbody>
                {sich.map(s => (
                  <tr key={s.id}>
                    <td><b>{s.label}</b><br /><span className="ui-table-sub">{s.was}</span></td>
                    <td>{vorStunden(s.age_hours)}</td>
                    <td className="r"><Tag tone={s.warn ? 'err' : s.file ? 'ok' : 'mute'}>{s.warn ? (s.file ? 'zu alt' : 'fehlt') : s.file ? 'ok' : 'keine'}</Tag></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel title="Zertifikate">
            <table className="ui-table">
              <tbody>
                {d.certificates.length === 0 && <tr><td>Keine Zertifikate lesbar.</td></tr>}
                {d.certificates.map(c => (
                  <tr key={c.label}>
                    <td><b>{c.label}</b></td>
                    <td>{c.days_left < 0 ? 'abgelaufen am' : 'läuft ab am'} {fmtTag(c.ablauf)}</td>
                    <td className="r"><Tag tone={c.days_left <= 7 ? 'err' : c.warn ? 'warn' : 'ok'}>{c.days_left} Tage</Tag></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel title="Updates" actions={<Link className="btn btn-secondary btn-sm" to="/it/docker">Zu Docker →</Link>}>
            <table className="ui-table">
              <tbody>
                <tr>
                  <td><b>Container</b></td>
                  <td>
                    {u?.laeuft && !u.geprueft_am ? 'Prüfung läuft, gleich neu prüfen.'
                      : mitUpdate.length ? mitUpdate.join(', ')
                      : 'alle prüfbaren Container sind aktuell'}
                    {u?.neue_version.map(v => <div key={v.name} className="ui-table-sub">{v.name}: Version {v.version} verfügbar</div>)}
                    {u?.geprueft_am && <div className="ui-table-sub">geprüft {fmtZeit(u.geprueft_am)}</div>}
                  </td>
                  <td className="r"><Tag tone={mitUpdate.length ? 'warn' : 'ok'}>{mitUpdate.length || 'ok'}</Tag></td>
                </tr>
                <tr>
                  <td><b>Server-Pakete</b></td>
                  <td>{!pakete ? 'nicht prüfbar' : pakete.gesamt === 0 ? 'alles aktuell' : `${pakete.gesamt} ${pakete.gesamt === 1 ? 'Aktualisierung' : 'Aktualisierungen'}, davon ${pakete.sicherheit} Sicherheit`}</td>
                  <td className="r">{pakete && <Tag tone={pakete.sicherheit ? 'warn' : pakete.gesamt ? 'mute' : 'ok'}>{pakete.gesamt || 'ok'}</Tag>}</td>
                </tr>
              </tbody>
            </table>
          </Panel>
        </div>
      </div>
    </div>
  );
}
