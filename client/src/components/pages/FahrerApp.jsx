import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '../ui';
import { json, datum, mb } from './einstellungen/fahrerAppApi';

// #666 Fahrer-App verteilen: neueste Release-APK herunterladen (alle mit Login), hochgeladen wird unter Einstellungen → App-Version (Recht fahrer.app: Geschäftsführung, Backoffice).
// Die App verlinkt bei „Update verfügbar“ auf diese Seite (https://randlweb.de/fahrer-app).

export default function FahrerApp() {
  const [stand, setStand] = useState(null);
  const [fehler, setFehler] = useState('');

  useEffect(() => {
    fetch('/api/fahrer-app').then(json).then(setStand).catch((e) => setFehler(e.message));
  }, []);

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

      {stand?.darfHochladen && <p style={{ margin: 0 }}><Link className="ui-link" to="/einstellungen/app-version">Neue Version hochladen (Einstellungen → App-Version)</Link></p>}
    </div>
  );
}
