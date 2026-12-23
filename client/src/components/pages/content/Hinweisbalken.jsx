// Hinweisbalken auf randl.group (Reiter in Inhalte → Website)
import { useState, useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Tag } from '../../ui'
import { Meldung, Laedt } from './bausteine'

const STYLES = [
  { id: 'rot',    label: 'Rot (Standard)' },
  { id: 'dunkel', label: 'Dunkel' },
  { id: 'hell',   label: 'Hell' },
]
const LIMITS = { badge: 20, text: 160, linkLabel: 40 }

const VORLAGEN = [
  { id: 'messe', label: 'Messe', v: {
    badge: 'Messe', text: "Rosenheimer Hochzeitsmesse · 28. + 29. November 2026 · KU'KO Rosenheim",
    linkUrl: '/news/hochzeitsmesse-rosenheim-2026/', linkLabel: 'Besuchen Sie uns', style: 'rot' } },
  { id: 'urlaub', label: 'Betriebsurlaub', v: {
    badge: 'Hinweis', text: 'Unser Büro ist im Betriebsurlaub. Anfragen beantworten wir danach.',
    linkUrl: '/kontakt/', linkLabel: 'Kontakt', style: 'dunkel' } },
  { id: 'feiertag', label: 'Feiertag', v: {
    badge: 'Hinweis', text: 'Am Feiertag ist unser Büro nicht besetzt.',
    linkUrl: '', linkLabel: '', style: 'hell' } },
]

// ISO (UTC) <-> Wert für <input type="datetime-local"> (lokale Zeit)
function isoToLocal(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
function localToIso(v) {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
function fmt(iso) {
  return new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Fallback-Farben wie in site-banner.js (nur Vorschau)
const PREVIEW = {
  rot:    { bg: 'var(--r, #a83020)', fg: '#fff', badgeBg: '#fff', badgeFg: 'var(--r, #a83020)' },
  dunkel: { bg: '#1c1c1c', fg: '#fff', badgeBg: '#fff', badgeFg: '#1c1c1c' },
  hell:   { bg: '#f1ebe0', fg: '#1c1c1c', badgeBg: '#1c1c1c', badgeFg: '#fff' },
}

function Vorschau({ cfg }) {
  const c = PREVIEW[cfg.style] || PREVIEW.rot
  return (
    <div role="region" aria-label="Vorschau" style={{
      background: c.bg, color: c.fg, minHeight: 44, padding: '6px 14px', display: 'flex',
      flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10, textAlign: 'center',
      fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 600, textTransform: 'uppercase',
      letterSpacing: '.12em', fontSize: 14, borderRadius: 7,
    }}>
      {cfg.badge && <span style={{ background: c.badgeBg, color: c.badgeFg, borderRadius: 999, padding: '2px 10px', fontSize: 12 }}>{cfg.badge}</span>}
      <span>{cfg.text || 'Ihr Text erscheint hier'}</span>
      {cfg.linkUrl && cfg.linkLabel && <span style={{ textDecoration: 'underline' }}>{cfg.linkLabel} →</span>}
    </div>
  )
}

const counter = (n, max) => <span style={{ float: 'right', fontFamily: 'var(--font-body)', fontSize: 13, fontWeight: 400, color: n > max ? 'var(--r)' : 'var(--text3)' }}>{n}/{max}</span>

// Stand des Balkens: { text, ton } – auch für die Übersicht der Inhalte-Zentrale
export function hinweisStand(cfg, now = Date.now()) {
  if (!cfg?.enabled) return { text: 'Aus', ton: 'mute' }
  if (cfg.endAt && Date.parse(cfg.endAt) <= now) return { text: 'Abgelaufen', ton: 'err' }
  if (cfg.startAt && Date.parse(cfg.startAt) > now) return { text: `Geplant ab ${fmt(cfg.startAt)}`, ton: 'warn' }
  return { text: cfg.endAt ? `Sichtbar bis ${fmt(cfg.endAt)}` : 'Sichtbar (ohne Ende)', ton: 'ok' }
}

export default function Hinweisbalken() {
  const [cfg, setCfg] = useState(null)
  const [meta, setMeta] = useState(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    fetch('/api/content/hinweis')
      .then(r => r.json())
      .then(d => { setCfg(d); setMeta({ updatedAt: d.updatedAt, updatedBy: d.updatedBy }) })
      .catch(() => setMsg({ ok: false, text: 'Laden fehlgeschlagen' }))
  }, [])

  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }))

  const status = useMemo(() => hinweisStand(cfg), [cfg])

  async function save() {
    setSaving(true); setMsg(null)
    try {
      const body = { enabled: !!cfg.enabled, badge: cfg.badge || '', text: cfg.text || '', linkUrl: cfg.linkUrl || '',
        linkLabel: cfg.linkLabel || '', style: cfg.style || 'rot', startAt: cfg.startAt || null, endAt: cfg.endAt || null }
      const r = await fetch('/api/content/hinweis', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Speichern fehlgeschlagen')
      setCfg(d); setMeta({ updatedAt: d.updatedAt, updatedBy: d.updatedBy })
      setMsg({ ok: true, text: 'Gespeichert. Änderung ist nach ca. 1–5 Minuten auf der Website sichtbar.' })
    } catch (e) {
      setMsg({ ok: false, text: e.message })
    } finally { setSaving(false) }
  }

  if (!cfg) return msg ? <Meldung msg={msg} /> : <Laedt />

  return (
    <div className="ui-form" style={{ maxWidth: 780 }}>
      <p className="ui-hint">Schmaler Balken oben auf allen Seiten von randl.group. Eine Änderung ist nach etwa 1 bis 5 Minuten auf der Website sichtbar.</p>

      <Vorschau cfg={cfg} />
      <div className="ui-aktionen">
        <Tag tone={status.ton}>{status.text}</Tag>
        {meta?.updatedAt && <span className="ui-hint">zuletzt geändert {fmt(meta.updatedAt)}{meta.updatedBy ? ` von ${meta.updatedBy}` : ''}</span>}
      </div>

      <label className="ui-check">
        <input type="checkbox" checked={!!cfg.enabled} onChange={e => set('enabled', e.target.checked)} />
        Balken einschalten
      </label>

      <div>
        <span className="form-label">Vorlage (füllt nur das Formular)</span>
        <div className="ui-aktionen">
          {VORLAGEN.map(v => (
            <button key={v.id} type="button" className="btn btn-secondary" onClick={() => setCfg(c => ({ ...c, ...v.v }))}>{v.label}</button>
          ))}
        </div>
      </div>

      <div>
        <label className="form-label" htmlFor="hb-badge">Badge (optional){counter((cfg.badge || '').length, LIMITS.badge)}</label>
        <input id="hb-badge" className="form-input" value={cfg.badge || ''} onChange={e => set('badge', e.target.value)} />
      </div>
      <div>
        <label className="form-label" htmlFor="hb-text">Text{counter((cfg.text || '').length, LIMITS.text)}</label>
        <textarea id="hb-text" rows={2} className="form-textarea" value={cfg.text || ''} onChange={e => set('text', e.target.value)} />
      </div>
      <div className="ui-spalten">
        <div>
          <label className="form-label" htmlFor="hb-url">Link-Ziel (/pfad oder https://…)</label>
          <input id="hb-url" className="form-input" value={cfg.linkUrl || ''} onChange={e => set('linkUrl', e.target.value)} />
        </div>
        <div>
          <label className="form-label" htmlFor="hb-lbl">Link-Text{counter((cfg.linkLabel || '').length, LIMITS.linkLabel)}</label>
          <input id="hb-lbl" className="form-input" value={cfg.linkLabel || ''} onChange={e => set('linkLabel', e.target.value)} />
        </div>
      </div>
      <div className="ui-spalten">
        <div>
          <label className="form-label" htmlFor="hb-style">Stil</label>
          <select id="hb-style" className="form-select" value={cfg.style || 'rot'} onChange={e => set('style', e.target.value)}>
            {STYLES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <div>
          <label className="form-label" htmlFor="hb-von">Sichtbar ab (optional)</label>
          <input id="hb-von" type="datetime-local" className="form-input" value={isoToLocal(cfg.startAt)} onChange={e => set('startAt', localToIso(e.target.value))} />
        </div>
        <div>
          <label className="form-label" htmlFor="hb-bis">Sichtbar bis (optional)</label>
          <input id="hb-bis" type="datetime-local" className="form-input" value={isoToLocal(cfg.endAt)} onChange={e => set('endAt', localToIso(e.target.value))} />
        </div>
      </div>

      <div className="ui-aktionen">
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Speichert…' : 'Speichern'}</button>
        <Link className="ui-link" to="/finance/kunden/mitteilungen">Mitteilungen an Shop-Kunden stehen im Gashandel →</Link>
      </div>
      <Meldung msg={msg} />
    </div>
  )
}
