import { useState, useEffect, useCallback } from 'react';
import { Panel } from '../ui';

// #666 Fahrer-App verteilen: neueste Release-APK herunterladen (alle mit Login), hochladen nur mit Recht fahrer.app (Geschäftsführung, Backoffice).
// Die App verlinkt bei „Update verfügbar“ auf diese Seite (https://randlweb.de/fahrer-app).

const datum = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–');
const mb = (b) => `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;

async function json(r) {
  const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Fehler ' + r.status);
  return d;
}

export default function FahrerApp() {
  const [stand, setStand] = useState(null);
  const [fehler, setFehler] = useState('');

  const laden = useCallback(async () => {
    try { setStand(await json(await fetch('/api/fahrer-app'))); setFehler(''); } catch (e) { setFehler(e.message); }
  }, []);
  useEffect(() => { laden(); }, [laden]);

  const v = stand?.neueste;
  return (
    <div style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 className="page-title">Fahrer-App</h1>
        <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)' }}>Die App für Fahrer-Tablet, Notfall-Handy und Lager herunterladen und installieren.</p>
      </div>
      {fehler && <div className="alert alert-error" role="alert">✗ {fehler}</div>}

      <Panel title="Aktuelle Version">
        <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!stand && !fehler && <p>Wird geladen …</p>}
          {stand && !v && <p>Es ist noch keine Version hochgeladen.</p>}
          {v && (
            <>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{v.versionName} <span style={{ fontSize: 14, fontWeight: 400, color: 'var(--text3)' }}>(versionCode {v.versionCode})</span></div>
              <div style={{ color: 'var(--text2)' }}>vom {datum(v.hochgeladenAm)} · {mb(v.groesse)}</div>
              {v.hinweis && <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{v.hinweis}</p>}
              <div><a className="btn btn-primary" href="/api/fahrer-app/download" style={{ fontSize: 17, padding: '12px 22px' }}>App herunterladen</a></div>
            </>
          )}
        </div>
      </Panel>

      <Panel title="So geht das Update">
        <div className="ui-panel-body">
          <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8, lineHeight: 1.45 }}>
            <li><strong>Vorher alles senden:</strong> In der App darf nichts mehr warten (Symbol „wartet auf Netz“ ist weg).</li>
            <li><strong>Samsung:</strong> Einstellungen → Sicherheit und Datenschutz → <strong>„Automatische Sperre“</strong> kurz ausschalten. Sonst lässt das Gerät keine App aus dem Browser zu.</li>
            <li>Oben auf <strong>„App herunterladen“</strong> tippen und die Datei öffnen. Fragt Android, ob der Browser Apps installieren darf: erlauben.</li>
            <li><strong>Play Protect</strong> prüft die Datei und meldet sich eventuell. Das ist normal: „Trotzdem installieren“ bzw. „Details → Trotzdem installieren“.</li>
            <li>„Aktualisieren“ bestätigen. Die Daten in der App bleiben erhalten.</li>
            <li>Danach die <strong>„Automatische Sperre“ wieder einschalten</strong>.</li>
          </ol>
        </div>
      </Panel>

      {stand?.darfHochladen && <Hochladen versionen={stand.versionen || []} neueste={v} onGeaendert={laden} />}
    </div>
  );
}

function Hochladen({ versionen, neueste, onGeaendert }) {
  const [datei, setDatei] = useState(null);
  const [versionCode, setVersionCode] = useState('');
  const [versionName, setVersionName] = useState('');
  const [hinweis, setHinweis] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState(null);

  const hochladen = async (e) => {
    e.preventDefault();
    if (!datei) return setMeldung({ fehler: true, text: 'Bitte eine .apk-Datei wählen' });
    const fd = new FormData();
    fd.append('versionCode', versionCode);
    fd.append('versionName', versionName);
    fd.append('hinweis', hinweis);
    fd.append('datei', datei);
    setLaeuft(true); setMeldung(null);
    try {
      const v = await json(await fetch('/api/fahrer-app', { method: 'POST', body: fd }));
      setMeldung({ text: `${v.versionName} (${v.versionCode}) ist online. Die Geräte sehen sie beim nächsten Abgleich.` });
      setDatei(null); setVersionCode(''); setVersionName(''); setHinweis('');
      e.target.reset();
      onGeaendert();
    } catch (err) { setMeldung({ fehler: true, text: err.message }); }
    setLaeuft(false);
  };

  const entfernen = async (x) => {
    if (!window.confirm(`Version ${x.versionName} (${x.versionCode}) samt Datei entfernen?`)) return;
    try { await json(await fetch(`/api/fahrer-app/${x.versionCode}`, { method: 'DELETE' })); onGeaendert(); } catch (err) { setMeldung({ fehler: true, text: err.message }); }
  };

  return (
    <Panel title="Neue Version hochladen">
      <div className="ui-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ margin: 0, color: 'var(--text2)' }}>
          Nur die signierte Release-APK. versionCode und versionName stehen in <code>fahrer-app/android/app/build.gradle</code>.
          {neueste && <> Der versionCode muss größer als {neueste.versionCode} sein.</>}
        </p>
        <form onSubmit={hochladen} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input className="form-input" type="file" accept=".apk,application/vnd.android.package-archive" onChange={(e) => setDatei(e.target.files?.[0] || null)} />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>versionCode
              <input className="form-input" inputMode="numeric" value={versionCode} onChange={(e) => setVersionCode(e.target.value)} style={{ width: 140 }} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>versionName
              <input className="form-input" value={versionName} onChange={(e) => setVersionName(e.target.value)} placeholder="0.11.0" style={{ width: 180 }} required />
            </label>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>Was ist neu (optional, steht auf der Download-Seite)
            <textarea className="form-input" rows={2} maxLength={500} value={hinweis} onChange={(e) => setHinweis(e.target.value)} />
          </label>
          <div><button className="btn btn-primary" type="submit" disabled={laeuft}>{laeuft ? 'Lädt hoch …' : 'Hochladen'}</button></div>
        </form>
        {meldung && <div className={`alert ${meldung.fehler ? 'alert-error' : 'alert-info'}`} role="status">{meldung.fehler ? '✗ ' : '✓ '}{meldung.text}</div>}

        {versionen.length > 0 && (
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
        )}
      </div>
    </Panel>
  );
}
