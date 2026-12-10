// Gemeinsame Teile der Inhalte-Zentrale (#676): Seitenkopf, Meldung, Chips, Ablagefläche, Dialog.
// Farben und Klassen stehen in styles/global.css (Abschnitt „Inhalte-Zentrale“).
import { useState, useRef, useEffect } from 'react'

export function Seitenkopf({ titel, text, children }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
      <div style={{ marginRight: 'auto', minWidth: 0 }}>
        <h1 className="page-title">{titel}</h1>
        {text && <p className="page-subtitle" style={{ fontSize: 15, color: 'var(--text2)', maxWidth: 760 }}>{text}</p>}
      </div>
      {children}
    </div>
  )
}

/** msg: { ok: true|false, text } oder { type: 'ok'|'err', text } */
export function Meldung({ msg, style }) {
  if (!msg?.text) return null
  const ok = msg.ok === true || msg.type === 'ok'
  return <div role="status" className={`ui-meldung ui-meldung--${ok ? 'ok' : 'err'}`} style={style}>{msg.text}</div>
}

export const Laedt = ({ text = 'Lädt…' }) => <div style={{ color: 'var(--text2)', padding: 28, fontSize: 15 }}>{text}</div>

/** Filter-Chips. items: [{ id, label, count }] */
export function Chips({ items, value, onChange, label = 'Filter' }) {
  return (
    <div className="ui-chips" role="group" aria-label={label}>
      {items.map(i => (
        <button key={i.id} type="button" className="ui-chip" aria-pressed={i.id === value} onClick={() => onChange(i.id)}>
          {i.label}{i.count != null && <span>{i.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Ablagefläche: Klick öffnet die Dateiauswahl, Ziehen legt Dateien ab. onFiles bekommt ein Array. */
export function Ablage({ onFiles, accept, multiple = false, text = 'Datei hierher ziehen oder auswählen', hint, disabled = false }) {
  const [drag, setDrag] = useState(false)
  const ref = useRef(null)
  const gib = list => { const f = [...(list || [])]; if (f.length) onFiles(multiple ? f : f.slice(0, 1)) }
  return (
    <>
      <button type="button" disabled={disabled} className={`ui-drop${drag ? ' is-drag' : ''}`}
        onClick={() => ref.current?.click()}
        onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); if (!disabled) gib(e.dataTransfer.files) }}>
        {text}
        {hint && <small>{hint}</small>}
      </button>
      <input ref={ref} type="file" accept={accept} multiple={multiple} hidden onChange={e => { gib(e.target.files); e.target.value = '' }} />
    </>
  )
}

/** Dialog über der Seite. Esc und Klick daneben schließen. */
export function Dialog({ titel, onClose, children, breite = 620 }) {
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={titel} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', overflowY: 'auto' }}>
      <div className="ui-panel" style={{ width: '100%', maxWidth: breite, boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>
        <div className="ui-panel-head">
          <h2 className="ui-panel-title">{titel}</h2>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Schließen">✕</button>
        </div>
        <div className="ui-panel-body">{children}</div>
      </div>
    </div>
  )
}

export const zeitDe = iso => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

/** Beschriftetes Eingabefeld für Formularzeilen. breite: feste Breite in px oder CSS-Wert (z. B. '1 1 220px' als flex). */
export function Feld({ label, breite = 160, flex, children }) {
  return (
    <label style={{ display: 'grid', gap: 4, minWidth: 0, ...(flex ? { flex } : { width: breite }) }}>
      <span className="form-label" style={{ margin: 0 }}>{label}</span>
      {children}
    </label>
  )
}
