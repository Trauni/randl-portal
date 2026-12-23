import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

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
      <h2 className="section-title">Fahrer-App</h2>
      <div className="card fahrer-app">
        <span>Version <strong>{app.versionName}</strong> <span className="card-sub">vom {datum(app.hochgeladenAm)}</span></span>
        {app.hinweis && <span className="card-sub vorzeilen">{app.hinweis}</span>}
        <a className="btn-primary" href="/api/fahrer-app/download">
          <Download size={18} />App herunterladen
        </a>
        <details className="dash-details">
          <summary>So geht das Update</summary>
          <ol>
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
