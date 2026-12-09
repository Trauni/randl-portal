import { useEffect, useState } from 'react'
import { Smartphone, Download } from 'lucide-react'

// #666: Fahrer-App herunterladen, ganz unten im Dashboard. Gleiche API wie die Seite „Fahrer-App“ am PC (/fahrer-app).
// Hochladen geht nur am PC. Ohne hochgeladene Version erscheint die Karte nicht.
const datum = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '')

export default function FahrerAppKarte() {
  const [app, setApp] = useState(null)
  useEffect(() => {
    fetch('/api/fahrer-app', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null)).then((d) => d && setApp(d.neueste)).catch(() => {})
  }, [])
  if (!app) return null

  return (
    <>
      <h2 className="section-title"><Smartphone size={17} />Fahrer-App</h2>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'stretch' }}>
        <span>Version <strong>{app.versionName}</strong> <span className="card-sub">vom {datum(app.hochgeladenAm)}</span></span>
        {app.hinweis && <span className="card-sub" style={{ whiteSpace: 'pre-line' }}>{app.hinweis}</span>}
        <a className="btn btn-primary" href="/api/fahrer-app/download" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', textDecoration: 'none', padding: 13, borderRadius: 10, fontWeight: 500, fontSize: 15 }}>
          <Download size={18} />App herunterladen
        </a>
        <details className="dash-details" style={{ margin: 0 }}>
          <summary>So geht das Update</summary>
          <ol style={{ margin: '8px 0 0', paddingLeft: 20, lineHeight: 1.45 }}>
            <li><strong>Vorher alles senden:</strong> In der App darf nichts mehr warten.</li>
            <li><strong>Samsung:</strong> Einstellungen → Sicherheit und Datenschutz → „Automatische Sperre“ kurz ausschalten.</li>
            <li>„App herunterladen“ tippen, Datei öffnen, Installieren aus dem Browser erlauben.</li>
            <li><strong>Play Protect</strong> prüft die Datei, das ist normal: „Trotzdem installieren“.</li>
            <li>„Aktualisieren“ bestätigen, die Daten bleiben erhalten.</li>
            <li>Danach die „Automatische Sperre“ wieder einschalten.</li>
          </ol>
        </details>
      </div>
    </>
  )
}
