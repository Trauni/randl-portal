// Bilder für „Aktuelles“ (randl.group/news/img/) – Gruppe „Aktuelles“ im Reiter Bilder und Bildauswahl im Beitrags-Editor.
// Hochladen → WebP 2048 px + Vorschau 640 px, ohne Metadaten (src/services/aktuelles.js).
import { useState, useEffect, useRef, useCallback } from 'react'
import { Meldung, Laedt } from './bausteine'

const API = '/api/content/aktuelles/bilder'
async function api(url, opts) {
  const r = await fetch(url, opts)
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Aktion fehlgeschlagen')
  return d
}

// auswahl: null = reine Verwaltung; sonst { mehrfach, gewaehlt: [file], onWahl(files) } für die Bildauswahl im Editor
export default function AktuellesBilder({ auswahl = null }) {
  const [bilder, setBilder] = useState(null)
  const [limits, setLimits] = useState({ alt: 140, nachweis: 100 })
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [alt, setAlt] = useState('')
  const [nachweis, setNachweis] = useState('')
  const [edit, setEdit] = useState(null)          // { file, alt, nachweis }
  const [gewaehlt, setGewaehlt] = useState(auswahl?.gewaehlt || [])
  const fileRef = useRef(null)

  const load = useCallback(async () => {
    try { const d = await api(API); setBilder(d.bilder); setLimits(d.limits) }
    catch (e) { setMsg({ ok: false, text: e.message }) }
  }, [])
  useEffect(() => { load() }, [load])

  async function hochladen(files) {
    if (!files?.length) return
    setBusy(true); setMsg(null)
    try {
      const fd = new FormData()
      for (const f of files) fd.append('bilder', f)
      fd.append('alt', alt); fd.append('nachweis', nachweis)
      const d = await api(API, { method: 'POST', body: fd })
      setMsg({ ok: true, text: `${d.hinzugefuegt.length} Bild(er) hochgeladen${d.doppelt.length ? `, ${d.doppelt.length} war(en) schon vorhanden` : ''}.` })
      setAlt(''); setNachweis('')
      if (auswahl) {
        const neu = [...d.hinzugefuegt, ...d.doppelt]
        setGewaehlt(g => (auswahl.mehrfach ? [...new Set([...g, ...neu])] : neu.slice(0, 1)))
      }
      await load()
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  async function speichern() {
    setBusy(true); setMsg(null)
    try {
      await api(`${API}/${edit.file}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alt: edit.alt, nachweis: edit.nachweis }) })
      setEdit(null); await load()
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setBusy(false) }
  }

  async function loeschen(b) {
    if (!window.confirm(`Bild „${b.alt || b.file}“ endgültig löschen?`)) return
    setBusy(true); setMsg(null)
    try { await api(`${API}/${b.file}`, { method: 'DELETE' }); await load() }
    catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setBusy(false) }
  }

  function waehle(file) {
    if (!auswahl) return
    setGewaehlt(g => (auswahl.mehrfach ? (g.includes(file) ? g.filter(f => f !== file) : [...g, file]) : [file]))
  }

  return (
    <div>
      {!auswahl && <p className="ui-hint" style={{ marginBottom: 12 }}>randl.group/news/img/ · WebP, höchstens 2048 px, dazu eine Vorschau mit 640 px · ohne EXIF. Verwendet werden die Bilder in den Beiträgen unter „Aktuelles“.</p>}

      <div className="ui-form" style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-card)', padding: 14, marginBottom: 16 }}>
        <div className="ui-spalten">
          <div>
            <label className="form-label" htmlFor="ab-alt">Bildbeschreibung (Alt-Text) für den Upload</label>
            <input id="ab-alt" className="form-input" maxLength={limits.alt} value={alt} onChange={e => setAlt(e.target.value)} placeholder="z. B. Galazelt mit gedeckter Tafel" />
          </div>
          <div>
            <label className="form-label" htmlFor="ab-nw">Bildnachweis (optional)</label>
            <input id="ab-nw" className="form-input" maxLength={limits.nachweis} value={nachweis} onChange={e => setNachweis(e.target.value)} placeholder="z. B. Foto: Max Muster" />
          </div>
        </div>
        <div className="ui-aktionen">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple style={{ display: 'none' }} onChange={e => hochladen([...e.target.files])} />
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
            className="btn btn-primary">{busy ? 'Lädt hoch…' : 'Bilder hochladen'}</button>
          <span className="ui-hint">JPG, PNG, WebP oder HEIC, bis 30 MB, max. 20 auf einmal. Nur eigene Bilder oder Bilder mit Freigabe.</span>
        </div>
      </div>

      <Meldung msg={msg} style={{ marginBottom: 12 }} />

      {!bilder ? <Laedt />
        : !bilder.length ? <p className="ui-hint">Noch keine Bilder hochgeladen.</p>
        : (
          <div className="ui-kacheln" style={{ '--kachel': '190px' }}>
            {bilder.map(b => {
              const an = gewaehlt.includes(b.file)
              return (
                <div key={b.file} className="ui-kachel" style={an ? { outline: '3px solid var(--r)', outlineOffset: -1 } : undefined}>
                  <button type="button" onClick={() => (auswahl ? waehle(b.file) : window.open(b.url, '_blank', 'noopener'))} aria-pressed={auswahl ? an : undefined}
                    title={auswahl ? (an ? 'Auswahl aufheben' : 'Auswählen') : 'Großes Bild öffnen'}
                    style={{ border: 'none', padding: 0, background: 'var(--bg3)', cursor: 'pointer', aspectRatio: '4 / 3', display: 'block' }}>
                    <img src={b.thumb} alt={b.alt} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </button>
                  <div className="ui-kachel-body">
                    {edit?.file === b.file ? (
                      <>
                        <input className="form-input" maxLength={limits.alt} value={edit.alt} aria-label="Alt-Text" onChange={e => setEdit({ ...edit, alt: e.target.value })} />
                        <input className="form-input" maxLength={limits.nachweis} value={edit.nachweis} aria-label="Bildnachweis" placeholder="Bildnachweis" onChange={e => setEdit({ ...edit, nachweis: e.target.value })} />
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={speichern}>Speichern</button>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdit(null)}>Abbrechen</button>
                        </div>
                      </>
                    ) : (
                      <>
                        <span style={{ color: b.alt ? 'var(--text1)' : 'var(--err-fg)', fontWeight: b.alt ? 400 : 700 }}>{b.alt || 'Alt-Text fehlt'}</span>
                        {b.nachweis && <span style={{ color: 'var(--text3)' }}>{b.nachweis}</span>}
                        <span style={{ color: 'var(--text3)' }}>{b.w} × {b.h}{b.verwendet.length ? ` · in: ${b.verwendet.join(', ')}` : ' · unbenutzt'}</span>
                        <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdit({ file: b.file, alt: b.alt || '', nachweis: b.nachweis || '' })}>Text ändern</button>
                          {!auswahl && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || b.verwendet.length > 0} title={b.verwendet.length ? 'Wird noch in einem Beitrag verwendet' : undefined} onClick={() => loeschen(b)}>Löschen</button>}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

      {auswahl && (
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, position: 'sticky', bottom: 0, background: 'var(--bg1)', padding: '10px 0' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => auswahl.onWahl(null)}>Abbrechen</button>
          <button type="button" disabled={!auswahl.mehrfach && !gewaehlt.length}
            className="btn btn-primary"
            onClick={() => auswahl.onWahl(gewaehlt.map(f => bilder.find(b => b.file === f)).filter(Boolean))}>
            {auswahl.mehrfach ? `${gewaehlt.length} Bild(er) übernehmen` : 'Bild übernehmen'}
          </button>
        </div>
      )}
    </div>
  )
}
