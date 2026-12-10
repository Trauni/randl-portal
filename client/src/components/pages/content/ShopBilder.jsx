// Bilder im Gasshop (Reiter in Inhalte → Gasshop): Kategorie-Kacheln und Produktbilder. Wirken sofort, ohne Rebuild.
// Backend: /api/shop-images
import { useState, useEffect, useCallback } from 'react'
import { Panel, Tag } from '../../ui'
import { Meldung, Laedt, Ablage } from './bausteine'

const API = '/api/shop-images'
const CAT_IDS = ['ALLE', 'HEIZUNG', 'CAMPING', 'GASTRO', 'TECHNIK']
const CAT_LABELS = { ALLE: 'Alle Produkte', HEIZUNG: 'Heizgase', CAMPING: 'Camping Gase', GASTRO: 'Gastro Gase', TECHNIK: 'Technische Gase' }
const kb = n => `${(n / 1024).toFixed(1)} KB`
const tag = t => new Date(t).toLocaleDateString('de-DE')

async function hochladen(type, id, file) {
  const fd = new FormData()
  fd.append('type', type); fd.append('id', id); fd.append('file', file)
  const res = await fetch(`${API}/upload`, { method: 'POST', body: fd })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Hochladen fehlgeschlagen')
}
async function entfernen(type, filename) {
  const res = await fetch(`${API}/${type}/${filename}`, { method: 'DELETE' })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Löschen fehlgeschlagen')
}

function Kategorien({ categories, onRefresh }) {
  const [laeuft, setLaeuft] = useState({})
  const [msg, setMsg] = useState(null)

  const upload = async (id, file) => {
    setMsg(null); setLaeuft(p => ({ ...p, [id]: true }))
    try { await hochladen('category', id, file); setMsg({ ok: true, text: `${CAT_LABELS[id]}: Bild hochgeladen.` }); onRefresh() }
    catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setLaeuft(p => ({ ...p, [id]: false })) }
  }
  const zurueck = async id => {
    if (!window.confirm(`Eigenes Bild für „${CAT_LABELS[id]}“ entfernen? Der Shop zeigt dann wieder das Standardbild.`)) return
    setMsg(null)
    try { await entfernen('category', `cat-${id}.jpg`); setMsg({ ok: true, text: `${CAT_LABELS[id]}: zurück auf das Standardbild.` }); onRefresh() }
    catch (e) { setMsg({ ok: false, text: e.message }) }
  }

  return (
    <Panel title="Kategorie-Kacheln">
      <div className="ui-panel-body" style={{ display: 'grid', gap: 12 }}>
        <p className="ui-hint">JPG im Querformat, 640 × 480 px. Die Änderung ist sofort im Shop sichtbar.</p>
        <Meldung msg={msg} />
        <div className="ui-kacheln">
          {CAT_IDS.map(id => {
            const cat = categories?.find(c => c.id === id)
            return (
              <div key={id} className="ui-kachel">
                <div style={{ height: 110, background: 'var(--bg2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {cat?.exists && cat.url
                    ? <img src={cat.url} alt={CAT_LABELS[id]} style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { e.target.style.display = 'none' }} />
                    : <span className="ui-hint">kein Bild</span>}
                </div>
                <div className="ui-kachel-body">
                  <div className="ui-aktionen" style={{ gap: 6 }}>
                    <b style={{ fontSize: 15, color: 'var(--text1)', marginRight: 'auto' }}>{CAT_LABELS[id]}</b>
                    <Tag tone={cat?.custom ? 'ok' : 'mute'}>{cat?.custom ? 'eigenes Bild' : cat?.exists ? 'Standard' : 'fehlt'}</Tag>
                  </div>
                  {cat?.size && <span>{kb(cat.size)} · {tag(cat.mtime)}</span>}
                  <Ablage onFiles={f => upload(id, f[0])} accept=".jpg,.jpeg,image/jpeg" disabled={!!laeuft[id]}
                    text={laeuft[id] ? 'Lädt hoch…' : 'JPG hierher ziehen oder auswählen'} />
                  {cat?.custom && <button type="button" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} onClick={() => zurueck(id)}>Zurück auf Standardbild</button>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Panel>
  )
}

function Produkte({ products, onRefresh }) {
  const [file, setFile] = useState(null)
  const [artikelnr, setArtikelnr] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const [msg, setMsg] = useState(null)
  const [suche, setSuche] = useState('')

  const upload = async () => {
    setMsg(null); setLaeuft(true)
    try {
      await hochladen('product', artikelnr.trim(), file)
      setMsg({ ok: true, text: `Bild für „${artikelnr.trim()}“ hochgeladen.` }); setFile(null); setArtikelnr(''); onRefresh()
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setLaeuft(false) }
  }
  const loeschen = async p => {
    if (!window.confirm(`Eigenes Produktbild „${p.filename}“ entfernen?`)) return
    try { await entfernen('product', p.filename); setMsg({ ok: true, text: `${p.filename} entfernt.` }); onRefresh() }
    catch (e) { setMsg({ ok: false, text: e.message }) }
  }
  const liste = (products || []).filter(p => !suche || p.filename.toLowerCase().includes(suche.toLowerCase()))

  return (
    <Panel title="Produktbilder" actions={
      <input type="search" className="form-input" style={{ width: 200, fontSize: 14 }} value={suche} onChange={e => setSuche(e.target.value)} placeholder="Artikelnummer suchen" aria-label="Produktbilder durchsuchen" />
    }>
      <div className="ui-panel-body ui-form">
        <p className="ui-hint">JPG, quadratisch (zum Beispiel 400 × 400 px), weißer Hintergrund. Der Dateiname ist die Artikelnummer.</p>
        <Meldung msg={msg} />
        <div className="ui-spalten" style={{ alignItems: 'end' }}>
          <div>
            <Ablage onFiles={f => setFile(f[0])} accept=".jpg,.jpeg,image/jpeg" text={file ? `${file.name} (${kb(file.size)})` : 'JPG hierher ziehen oder auswählen'} />
          </div>
          <div>
            <label className="form-label" htmlFor="sb-nr">Artikelnummer</label>
            <input id="sb-nr" className="form-input" value={artikelnr} onChange={e => setArtikelnr(e.target.value)} placeholder="z. B. RG-7801100" style={{ fontFamily: 'DM Mono, monospace' }} />
          </div>
          <div><button type="button" className="btn btn-primary" disabled={laeuft || !file || !artikelnr.trim()} onClick={upload}>{laeuft ? 'Lädt hoch…' : 'Hochladen'}</button></div>
        </div>
      </div>
      {!liste.length ? (
        <p className="ui-hint" style={{ padding: '0 14px 14px' }}>{suche ? `Keine Bilder für „${suche}“.` : 'Noch keine Produktbilder.'}</p>
      ) : (
        <div style={{ overflowX: 'auto', borderTop: '1px solid var(--border)' }}>
          <table className="ui-table">
            <thead><tr><th style={{ width: 60 }}>Bild</th><th>Artikelnummer</th><th>Herkunft</th><th className="r">Größe</th><th>Geändert</th><th /></tr></thead>
            <tbody>
              {liste.map(p => (
                <tr key={p.filename}>
                  <td><img src={p.url} alt="" loading="lazy" style={{ width: 40, height: 40, objectFit: 'contain', background: '#fff', borderRadius: 6, border: '1px solid var(--border)', display: 'block' }} onError={e => { e.target.style.visibility = 'hidden' }} /></td>
                  <td><b style={{ fontFamily: 'DM Mono, monospace' }}>{p.artikelnr}</b></td>
                  <td><Tag tone={p.custom ? 'ok' : 'mute'}>{p.custom ? 'eigenes Bild' : 'Standard'}</Tag></td>
                  <td className="r">{kb(p.size)}</td>
                  <td>{tag(p.mtime)}</td>
                  <td className="r">{p.custom && <button type="button" className="btn btn-secondary btn-sm" onClick={() => loeschen(p)}>{p.standard ? 'Zurücksetzen' : 'Entfernen'}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

export default function ShopBilder() {
  const [data, setData] = useState(null)
  const [fehler, setFehler] = useState(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}/list`)
      if (!res.ok) throw new Error('Laden fehlgeschlagen')
      setData(await res.json()); setFehler(null)
    } catch (e) { setFehler(e.message) }
  }, [])
  useEffect(() => { load() }, [load])

  if (fehler) return <Meldung msg={{ ok: false, text: fehler }} />
  if (!data) return <Laedt />
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Kategorien categories={data.categories} onRefresh={load} />
      <Produkte products={data.products} onRefresh={load} />
    </div>
  )
}
