// Bilder der Website randl.group (Reiter in Inhalte → Website): feste Bildplätze je Seite und die Bilder für „Aktuelles“.
// Backend: /api/content/bilder (wandelt nach WebP, höchstens 1920 px) und /api/content/aktuelles/bilder.
import { useState, useEffect, useRef, useCallback } from 'react'
import AktuellesBilder from './AktuellesBilder'
import { Meldung, Laedt, Chips, zeitDe } from './bausteine'

const GRUPPEN = [
  { id: 'landingpage', label: 'Startseite', pfad: 'randl.group' },
  { id: 'zelt',        label: 'Zeltverleih', pfad: 'randl.group/zelt/' },
  { id: 'gas',         label: 'Gashandel', pfad: 'randl.group/gas/' },
  { id: 'metall',      label: 'Maschinenbau', pfad: 'randl.group/metall/' },
  { id: 'fotobox',     label: 'Fotobox', pfad: 'randl.group/fotobox/' },
  { id: 'messe',       label: 'Messe', pfad: 'randl.group/messe/' },
  { id: 'aktuelles',   label: 'Aktuelles', pfad: 'randl.group/news/' },
]

function Bildplatz({ img, uploading, msg, onUpload }) {
  const [preview, setPreview] = useState(null)
  const [datei, setDatei] = useState(null)
  const fileRef = useRef(null)
  useEffect(() => { if (msg?.type === 'ok') { setPreview(null); setDatei(null); if (fileRef.current) fileRef.current.value = '' } }, [msg])

  const gewaehlt = e => {
    const f = e.target.files[0]
    if (!f) return
    setDatei(f)
    const reader = new FileReader()
    reader.onload = ev => setPreview(ev.target.result)
    reader.readAsDataURL(f)
  }

  return (
    <div className="ui-kachel">
      <div style={{ aspectRatio: '16/9', background: 'var(--bg2)', position: 'relative' }}>
        {preview ? <img src={preview} alt="Vorschau des neuen Bildes" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : img.exists ? <img src={`${img.url}?t=${img.mtime}`} alt={img.label} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { e.target.style.display = 'none' }} />
          : <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text2)', fontSize: 14 }}>Kein Bild vorhanden</div>}
        {preview && <span className="ui-tag ui-tag--warn" style={{ position: 'absolute', bottom: 8, right: 8 }}>Neue Vorschau</span>}
      </div>
      <div className="ui-kachel-body">
        <b style={{ fontSize: 15, color: 'var(--text1)' }}>{img.label}</b>
        <span>{img.file}{img.sizeKB > 0 ? ` · ${img.sizeKB} KB` : ''}{img.modified ? ` · ${zeitDe(img.modified)}` : ''}</span>
        <Meldung msg={msg} />
        <div className="ui-aktionen" style={{ marginTop: 'auto' }}>
          <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/*" hidden onChange={gewaehlt} />
          <button type="button" className="btn btn-secondary" style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} onClick={() => fileRef.current?.click()}>
            {datei ? datei.name : 'Datei wählen…'}
          </button>
          <button type="button" className="btn btn-primary" disabled={uploading || !datei} onClick={() => datei && onUpload(img.id, datei)}>{uploading ? 'Lädt…' : 'Hochladen'}</button>
        </div>
      </div>
    </div>
  )
}

function Bildplaetze({ group }) {
  const [images, setImages] = useState(null)
  const [fehler, setFehler] = useState(null)
  const [uploading, setUploading] = useState({})
  const [msgs, setMsgs] = useState({})

  const load = useCallback(() => {
    fetch(`/api/content/bilder/list?group=${group}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Laden fehlgeschlagen'))))
      .then(d => { setImages(d); setFehler(null) })
      .catch(e => setFehler(e.message))
  }, [group])
  useEffect(() => { setImages(null); load() }, [load])

  const setMsg = (id, type, text) => {
    setMsgs(prev => ({ ...prev, [id]: { type, text } }))
    setTimeout(() => setMsgs(prev => { const n = { ...prev }; delete n[id]; return n }), 5000)
  }
  const upload = async (target, file) => {
    setUploading(prev => ({ ...prev, [target]: true }))
    const fd = new FormData()
    fd.append('target', target); fd.append('image', file)
    try {
      const res = await fetch('/api/content/bilder/upload', { method: 'POST', body: fd })
      const data = await res.json()
      if (data.ok) { setMsg(target, 'ok', `${data.label} aktualisiert (${data.sizeKB} KB)`); load() }
      else setMsg(target, 'err', data.error || 'Fehler beim Hochladen')
    } catch (e) { setMsg(target, 'err', e.message) }
    setUploading(prev => ({ ...prev, [target]: false }))
  }

  if (fehler) return <Meldung msg={{ ok: false, text: fehler }} />
  if (!images) return <Laedt />
  return (
    <div className="ui-kacheln" style={{ '--kachel': '300px' }}>
      {images.map(img => <Bildplatz key={img.id} img={img} uploading={!!uploading[img.id]} msg={msgs[img.id]} onUpload={upload} />)}
    </div>
  )
}

export default function WebsiteBilder() {
  const [gruppe, setGruppe] = useState('landingpage')
  const g = GRUPPEN.find(x => x.id === gruppe)
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Chips label="Seite" value={gruppe} onChange={setGruppe} items={GRUPPEN} />
      {gruppe === 'aktuelles' ? <AktuellesBilder /> : (
        <>
          <p className="ui-hint">{g.pfad} · feste Bildplätze. JPG, PNG, WebP oder HEIC bis 30 MB, das Portal wandelt nach WebP (höchstens 1920 px). Die Kundengalerie hat einen eigenen Reiter.</p>
          <Bildplaetze group={gruppe} />
        </>
      )}
    </div>
  )
}
