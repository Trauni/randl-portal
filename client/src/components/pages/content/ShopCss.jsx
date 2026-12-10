// Zusatz-CSS für den Gasshop (Reiter in Inhalte → Gasshop). Ergänzt das Grund-CSS und wirkt sofort (gasshop #281).
import { useState, useEffect, useCallback } from 'react'
import { Tag } from '../../ui'
import CodeEditor from './CodeEditor'
import { Meldung, Laedt } from './bausteine'

const API = '/api/shop-cms/css'

export default function ShopCss() {
  const [css, setCss] = useState('')
  const [stand, setStand] = useState(null)   // null = noch nicht geladen
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(API)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'CSS laden fehlgeschlagen')
      setCss(data.css); setStand(data.css); setMsg(null)
    } catch (e) { setMsg({ ok: false, text: e.message }) }
  }, [])
  useEffect(() => { load() }, [load])

  const dirty = stand !== null && css !== stand
  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const res = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ css }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Speichern fehlgeschlagen')
      setStand(css); setMsg({ ok: true, text: 'Gespeichert. Sofort live auf shop.randl.group (Seite im Shop neu laden).' })
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setSaving(false) }
  }
  const neuLaden = () => { if (!dirty || window.confirm('Ungespeicherte Änderungen verwerfen und neu laden?')) load() }

  if (stand === null) return msg ? <Meldung msg={msg} /> : <Laedt />

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p className="ui-hint">Ergänzt das Grund-CSS des Shops und überschreibt es bei Bedarf. Änderungen sind sofort live. Suchen mit Strg+F.</p>
      <CodeEditor value={css} onChange={v => { setCss(v); setMsg(null) }} sprache="css" hoehe="520px" label="Zusatz-CSS des Gasshops" />
      <div className="ui-aktionen">
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty}>{saving ? 'Speichert…' : 'Speichern'}</button>
        {dirty && <button type="button" className="btn btn-secondary" onClick={() => { setCss(stand); setMsg(null) }}>Zurücksetzen</button>}
        {dirty && <Tag tone="warn">nicht gespeichert</Tag>}
        <span className="ui-hint">{css.split('\n').length} Zeilen · {css.length} Zeichen</span>
        <button type="button" className="btn btn-secondary" style={{ marginLeft: 'auto' }} onClick={neuLaden}>Neu laden</button>
      </div>
      <Meldung msg={msg} />
    </div>
  )
}
