import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '../../ui';
import { json, datum, mb } from './fahrerAppApi';

// Fahrer-App hochladen (#666), aus der Download-Seite hierher verschoben. Recht fahrer.app, geprüft auch auf dem Server.

export default function AppVersionTab() {
  const [stand, setStand] = useState(null);
  const [ladeFehler, setLadeFehler] = useState('');
  const laden = useCallback(() => fetch('/api/fahrer-app').then(json).then((d) => { setStand(d); setLadeFehler(''); }).catch((e) => setLadeFehler(e.message)), []);
  useEffect(() => { laden(); }, [laden]);
  const neueste = stand?.neueste;
  const versionen = stand?.versionen || [];

  const [datei, setDatei] = useState(null);
  const [hinweis, setHinweis] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState(null);

  const hochladen = async (e) => {
    e.preventDefault();
    if (!datei) return setMeldung({ fehler: true, text: 'Bitte eine .apk-Datei wählen' });
    const fd = new FormData();
    fd.append('hinweis', hinweis);
    fd.append('datei', datei);
    setLaeuft(true); setMeldung(null);
    try {
      const v = await json(await fetch('/api/fahrer-app', { method: 'POST', body: fd }));
      setMeldung({ text: `Aus der APK gelesen: ${v.versionName} (versionCode ${v.versionCode}). Sie ist online, die Geräte sehen sie beim nächsten Abgleich.` });
      setDatei(null); setHinweis('');
      e.target.reset();
      laden();
    } catch (err) { setMeldung({ fehler: true, text: err.message }); }
    setLaeuft(false);
  };

  const entfernen = async (x) => {
    if (!window.confirm(`Version ${x.versionName} (${x.versionCode}) samt Datei entfernen?`)) return;
    try { await json(await fetch(`/api/fahrer-app/${x.versionCode}`, { method: 'DELETE' })); laden(); } catch (err) { setMeldung({ fehler: true, text: err.message }); }
  };

  if (!stand) return <div style={{ color: 'var(--text3)', padding: 20 }}>{ladeFehler || 'Lade …'}</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--text2)', maxWidth: 760 }}>
        {neueste ? <>Online ist <b>{neueste.versionName}</b> vom {datum(neueste.hochgeladenAm)}.</> : 'Es ist noch keine Version hochgeladen.'}{' '}
        Die Geräte laden die App von der Seite <Link className="ui-link" to="/fahrer-app">Fahrer-App</Link>.
      </p>
      {ladeFehler && <div className="alert alert-error" role="alert">✗ {ladeFehler}</div>}
      <Panel title="Neue Version hochladen">
        <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, color: 'var(--text2)' }}>
            Nur die signierte Release-APK. Version und versionCode liest das Portal aus der Datei selbst.
            {neueste && <> Der versionCode muss größer als {neueste.versionCode} sein.</>}
          </p>
          <form onSubmit={hochladen} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="form-input" type="file" accept=".apk,application/vnd.android.package-archive" onChange={(e) => setDatei(e.target.files?.[0] || null)} />
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>Was ist neu (optional, steht auf der Download-Seite)
              <textarea className="form-input" rows={2} maxLength={500} value={hinweis} onChange={(e) => setHinweis(e.target.value)} />
            </label>
            <div><button className="btn btn-primary" type="submit" disabled={laeuft}>{laeuft ? 'Lädt hoch …' : 'Hochladen'}</button></div>
          </form>
          {meldung && <div className={`alert ${meldung.fehler ? 'alert-error' : 'alert-info'}`} role="status">{meldung.fehler ? '✗ ' : '✓ '}{meldung.text}</div>}
        </div>
      </Panel>

      {versionen.length > 0 && (
        <Panel title="Hochgeladene Versionen">
          <table className="ui-table">
            <thead><tr><th>Version</th><th>versionCode</th><th>Hochgeladen</th><th>von</th><th className="r">Größe</th><th /></tr></thead>
            <tbody>
              {versionen.map((x) => (
                <tr key={x.versionCode}>
                  <td>{x.versionName}</td><td>{x.versionCode}</td><td>{datum(x.hochgeladenAm)}</td><td>{x.hochgeladenVon || '–'}</td>
                  <td className="r">{mb(x.groesse)}</td>
                  <td className="r"><button className="btn btn-secondary btn-sm" type="button" onClick={() => entfernen(x)}>Entfernen</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}
