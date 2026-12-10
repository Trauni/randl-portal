// Seiten von randl.group bearbeiten (Reiter „Seiten“ in Inhalte → Website).
// Liste: alle Seiten. Editor: markierte Abschnitte als Text (TipTap) oder die ganze Seite als Code (CodeMirror).
// Backend: /api/content/cms – legt vor jedem Speichern eine Sicherung an.
import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { Tag } from '../../ui'
import CodeEditor from './CodeEditor'
import TextEditor from './TextEditor'
import { Meldung, Laedt, Chips, zeitDe } from './bausteine'

export const SEITEN_PFAD = '/content/website/seiten'

// ── Seiten-Liste ────────────────────────────────────────────────────
export function CmsPage() {
  const [pages, setPages] = useState(null)
  const [fehler, setFehler] = useState(null)

  useEffect(() => {
    fetch('/api/content/cms/pages')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Laden fehlgeschlagen'))))
      .then(setPages)
      .catch(e => setFehler(e.message))
  }, [])

  if (fehler) return <Meldung msg={{ ok: false, text: fehler }} />
  if (!pages) return <Laedt />

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p className="ui-hint">Seiteninhalt von randl.group. „Text“ heißt: markierte Abschnitte lassen sich ohne Code ändern. Vor jedem Speichern legt das Portal eine Sicherung an.</p>
      <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-card)' }}>
        <table className="ui-table" style={{ minWidth: 640 }}>
          <thead><tr><th>Seite</th><th>Bearbeiten als</th><th className="r">Größe</th><th>Geändert</th><th /></tr></thead>
          <tbody>
            {pages.map(p => (
              <tr key={p.id}>
                <td><Link to={`${SEITEN_PFAD}/${p.id}`} style={{ color: 'var(--text1)', fontWeight: 700, textDecoration: 'none' }}>{p.label}</Link><div className="ui-table-sub">{p.desc}</div></td>
                <td>{p.wysiwyg ? <Tag tone="ok">Text und Code</Tag> : <Tag>Code</Tag>}</td>
                <td className="r">{p.sizeKB > 0 ? `${p.sizeKB} KB` : '–'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{p.modified ? zeitDe(p.modified) : '–'}</td>
                <td className="r" style={{ whiteSpace: 'nowrap' }}>
                  <a className="btn btn-secondary btn-sm" href={p.previewUrl} target="_blank" rel="noreferrer">Ansehen ↗</a>{' '}
                  <Link className="btn btn-primary btn-sm" to={`${SEITEN_PFAD}/${p.id}`}>Bearbeiten</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Editor ──────────────────────────────────────────────────────────
export function CmsEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [page, setPage] = useState(null)
  const [fehler, setFehler] = useState(null)
  const [code, setCode] = useState('')
  const [codeStand, setCodeStand] = useState('')
  const [sectionUpdates, setSectionUpdates] = useState({})
  const [mode, setMode] = useState('code') // 'code' | 'wysiwyg'
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)

  const laden = useCallback(erstesMal => {
    fetch(`/api/content/cms/page/${id}`)
      .then(r => r.json().then(d => (r.ok ? d : Promise.reject(new Error(d.error || 'Seite nicht gefunden')))))
      .then(d => {
        setPage(d); setCode(d.content || ''); setCodeStand(d.content || ''); setSectionUpdates({})
        if (erstesMal && d.wysiwyg && d.sections?.length > 0) setMode('wysiwyg')   // Text zuerst, wenn es Abschnitte gibt
      })
      .catch(e => setFehler(e.message))
  }, [id])
  useEffect(() => { laden(true) }, [laden])

  const dirty = mode === 'code' ? code !== codeStand : Object.keys(sectionUpdates).length > 0
  useEffect(() => {
    if (!dirty) return undefined
    const w = e => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', w)
    return () => window.removeEventListener('beforeunload', w)
  }, [dirty])

  const handleSectionChange = useCallback((sectionId, html) => {
    setSectionUpdates(prev => ({ ...prev, [sectionId]: html }))
  }, [])

  const wechsel = m => {
    if (m === mode) return
    if (dirty && !window.confirm('Es gibt ungespeicherte Änderungen. Beim Wechsel der Ansicht gehen sie verloren. Trotzdem wechseln?')) return
    setCode(codeStand); setSectionUpdates({}); setMode(m)
  }
  const zurueck = () => {
    if (dirty && !window.confirm('Es gibt ungespeicherte Änderungen. Trotzdem verlassen?')) return
    navigate(SEITEN_PFAD)
  }

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const wys = mode === 'wysiwyg' && page?.wysiwyg
      const res = await fetch(`/api/content/cms/page/${id}/${wys ? 'wysiwyg' : 'code'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wys ? { updates: sectionUpdates } : { content: code }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || 'Speichern fehlgeschlagen')
      setMsg({ ok: true, text: 'Gespeichert. Die Seite ist sofort online.' })
      if (wys) laden(false); else setCodeStand(code)
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    setSaving(false)
  }

  if (fehler) return <Meldung msg={{ ok: false, text: fehler }} />
  if (!page) return <Laedt />
  const beides = page.wysiwyg && page.sections?.length > 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 46px - 36px)', gap: 12 }}>
      <div className="ui-aktionen" style={{ flexShrink: 0 }}>
        <button type="button" className="btn btn-secondary" onClick={zurueck}>← Alle Seiten</button>
        <h1 className="page-title" style={{ fontSize: 30 }}>{page.label}</h1>
        {dirty && <Tag tone="warn">ungespeicherte Änderungen</Tag>}
        <div className="ui-aktionen" style={{ marginLeft: 'auto' }}>
          {beides && <Chips label="Ansicht" value={mode} onChange={wechsel} items={[{ id: 'wysiwyg', label: 'Text' }, { id: 'code', label: 'Code' }]} />}
          {page.previewUrl && <a className="btn btn-secondary" href={page.previewUrl} target="_blank" rel="noreferrer">Ansehen ↗</a>}
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty}>{saving ? 'Speichert…' : 'Speichern'}</button>
        </div>
      </div>
      <Meldung msg={msg} />

      <div style={{ flex: 1, minHeight: 0 }}>
        {mode === 'code' ? (
          <CodeEditor value={code} onChange={setCode} sprache="html" label={`HTML der Seite ${page.label}`} />
        ) : (
          <div className="ui-panel" style={{ height: '100%', overflowY: 'auto' }}>
            <div className="ui-panel-body ui-form" style={{ maxWidth: 900 }}>
              <p className="ui-hint">Nur die markierten Abschnitte sind änderbar. Layout und Code der Seite bleiben unverändert.</p>
              {page.sections.map(s => (
                <div key={s.id}>
                  <span className="form-label">{s.label} <span style={{ fontFamily: 'DM Mono, monospace', fontSize: 12, fontWeight: 400, color: 'var(--text3)' }}>[{s.id}]</span></span>
                  <TextEditor inhalt={s.content} label={s.label} onChange={html => handleSectionChange(s.id, html)} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
