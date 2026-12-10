// Konverter (Inhalte → Konverter, #676): Bilder und Videos fürs Web umwandeln und herunterladen.
// Nichts wird veröffentlicht oder dauerhaft gespeichert. Backend: /api/content/konverter
import { useState, useEffect, useRef, useCallback } from 'react'
import { Panel, Tabs, Tag } from '../../ui'
import { Seitenkopf, Meldung, Ablage } from './bausteine'

const API = '/api/content/konverter'
const TABS = [{ id: 'bilder', label: 'Bilder' }, { id: 'videos', label: 'Videos' }]
const groesse = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function speichern(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
const nameAus = (res, std) => {
  const m = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '')
  try { return m ? decodeURIComponent(m[1]) : std } catch { return std }
}

function Bilder() {
  const [opt, setOpt] = useState({ format: 'webp', breite: '1920', qualitaet: '82' })
  const [liste, setListe] = useState([])   // { id, name, vorher, status, blob, ziel, nachher, mass, fehler }
  const [laeuft, setLaeuft] = useState(false)
  const nr = useRef(0)
  const set = k => e => setOpt(o => ({ ...o, [k]: e.target.value }))
  const aendern = (id, patch) => setListe(l => l.map(x => (x.id === id ? { ...x, ...patch } : x)))

  const wandeln = async files => {
    const neu = files.map(f => ({ id: ++nr.current, name: f.name, vorher: f.size, status: 'wartet', datei: f }))
    setListe(l => [...neu, ...l]); setLaeuft(true)
    for (const e of neu) {   // nacheinander, damit der Server nicht viele große Bilder zugleich im Speicher hält
      aendern(e.id, { status: 'laeuft' })
      try {
        const fd = new FormData()
        fd.append('datei', e.datei); fd.append('format', opt.format); fd.append('breite', opt.breite); fd.append('qualitaet', opt.qualitaet)
        const res = await fetch(`${API}/bild`, { method: 'POST', body: fd })
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Umwandlung fehlgeschlagen')
        const blob = await res.blob()
        aendern(e.id, { status: 'fertig', blob, ziel: nameAus(res, `bild.${opt.format}`), nachher: blob.size, mass: `${res.headers.get('X-Bild-Breite')} × ${res.headers.get('X-Bild-Hoehe')}`, datei: null })
      } catch (err) { aendern(e.id, { status: 'fehler', fehler: err.message, datei: null }) }
    }
    setLaeuft(false)
  }
  const fertige = liste.filter(x => x.status === 'fertig')

  return (
    <div className="ui-form">
      <p className="ui-hint">Macht aus Fotos schlanke Web-Bilder. GPS- und Kameradaten werden entfernt, Hochkant-Fotos richtig gedreht. Die Bilder werden nur umgewandelt und nirgends veröffentlicht.</p>
      <div className="ui-spalten">
        <div>
          <label className="form-label" htmlFor="kv-format">Format</label>
          <select id="kv-format" className="form-select" value={opt.format} onChange={set('format')}>
            <option value="webp">WebP (Standard fürs Web)</option>
            <option value="jpg">JPG (für Shop-Bilder, Mail, Word)</option>
            <option value="png">PNG (Logos, Transparenz)</option>
            <option value="avif">AVIF (am kleinsten, langsamer)</option>
          </select>
        </div>
        <div>
          <label className="form-label" htmlFor="kv-breite">Größte Breite</label>
          <select id="kv-breite" className="form-select" value={opt.breite} onChange={set('breite')}>
            <option value="0">Original lassen</option>
            <option value="2560">2560 px</option>
            <option value="1920">1920 px (Website)</option>
            <option value="1280">1280 px</option>
            <option value="800">800 px</option>
            <option value="640">640 px (Shop-Kachel)</option>
            <option value="400">400 px (Produktbild)</option>
          </select>
        </div>
        <div>
          <label className="form-label" htmlFor="kv-q">Qualität: {opt.qualitaet}{opt.format === 'png' ? ' (bei PNG ohne Wirkung)' : ''}</label>
          <input id="kv-q" type="range" min="40" max="100" step="1" value={opt.qualitaet} onChange={set('qualitaet')} style={{ width: '100%', accentColor: 'var(--r)' }} disabled={opt.format === 'png'} />
        </div>
      </div>
      <Ablage multiple onFiles={wandeln} disabled={laeuft} accept="image/*,.heic,.heif"
        text={laeuft ? 'Wandelt um…' : 'Bilder hierher ziehen oder auswählen'} hint="JPG, PNG, WebP, HEIC, AVIF, TIFF, GIF · je höchstens 40 MB" />

      {!!liste.length && (
        <>
          <div className="ui-aktionen">
            {fertige.length > 1 && <button type="button" className="btn btn-primary" onClick={() => fertige.forEach((x, i) => setTimeout(() => speichern(x.blob, x.ziel), i * 250))}>Alle {fertige.length} herunterladen</button>}
            <button type="button" className="btn btn-secondary" disabled={laeuft} onClick={() => setListe([])}>Liste leeren</button>
          </div>
          <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-card)' }}>
            <table className="ui-table" style={{ minWidth: 640 }}>
              <thead><tr><th>Datei</th><th className="r">Vorher</th><th className="r">Nachher</th><th>Maße</th><th>Stand</th><th /></tr></thead>
              <tbody>
                {liste.map(x => (
                  <tr key={x.id}>
                    <td><b>{x.ziel || x.name}</b>{x.ziel && <div className="ui-table-sub">aus {x.name}</div>}</td>
                    <td className="r">{groesse(x.vorher)}</td>
                    <td className="r">{x.nachher ? <>{groesse(x.nachher)} <span className="ui-table-sub">({Math.round((x.nachher / x.vorher) * 100)} %)</span></> : '–'}</td>
                    <td>{x.mass || '–'}</td>
                    <td>{x.status === 'fertig' ? <Tag tone="ok">fertig</Tag> : x.status === 'fehler' ? <Tag tone="err">{x.fehler}</Tag> : <Tag tone="warn">{x.status === 'laeuft' ? 'wandelt um' : 'wartet'}</Tag>}</td>
                    <td className="r">{x.status === 'fertig' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => speichern(x.blob, x.ziel)}>Herunterladen</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function Videos({ status }) {
  const [opt, setOpt] = useState({ format: 'mp4', hoehe: '720', ton: true })
  const [datei, setDatei] = useState(null)
  const [hoch, setHoch] = useState(null)      // Prozent beim Hochladen
  const [job, setJob] = useState(null)
  const [msg, setMsg] = useState(null)
  const xhr = useRef(null)

  // Stand der Umwandlung abfragen, solange sie läuft
  useEffect(() => {
    if (job?.status !== 'laeuft') return undefined
    const t = setInterval(async () => {
      try {
        const r = await fetch(`${API}/video/${job.id}`)
        const d = await r.json()
        if (!r.ok) throw new Error(d.error)
        setJob(d)
      } catch (e) { setJob(null); setMsg({ ok: false, text: e.message || 'Der Stand konnte nicht abgefragt werden' }) }
    }, 2000)
    return () => clearInterval(t)
  }, [job?.id, job?.status])

  const start = () => {
    setMsg(null); setJob(null); setHoch(0)
    const fd = new FormData()
    fd.append('format', opt.format); fd.append('hoehe', opt.hoehe); fd.append('ton', opt.ton ? '1' : '0'); fd.append('datei', datei)
    const x = new XMLHttpRequest()   // fetch meldet keinen Fortschritt beim Hochladen
    xhr.current = x
    x.open('POST', `${API}/video`)
    x.upload.onprogress = e => { if (e.lengthComputable) setHoch(Math.round((e.loaded / e.total) * 100)) }
    x.onload = () => {
      setHoch(null)
      let d = {}
      try { d = JSON.parse(x.responseText) } catch { /* kein JSON */ }
      if (x.status >= 200 && x.status < 300) setJob(d)
      else setMsg({ ok: false, text: d.error || 'Hochladen fehlgeschlagen' })
    }
    x.onerror = () => { setHoch(null); setMsg({ ok: false, text: 'Hochladen fehlgeschlagen' }) }
    x.onabort = () => setHoch(null)
    x.send(fd)
  }
  const abbrechen = async () => {
    if (hoch !== null) { xhr.current?.abort(); return }
    if (job) { await fetch(`${API}/video/${job.id}`, { method: 'DELETE' }).catch(() => {}); setJob(null) }
  }

  if (!status) return null
  if (!status.ffmpeg) {
    return <Meldung msg={{ ok: false, text: 'Für Videos fehlt auf dem Server das Programm ffmpeg. Sobald es installiert ist, funktioniert dieser Reiter ohne weitere Änderung.' }} />
  }
  const beschaeftigt = hoch !== null || job?.status === 'laeuft'

  return (
    <div className="ui-form">
      <p className="ui-hint">Macht aus Handy- oder Kamera-Videos eine kleine Datei, die jeder Browser abspielt. Ortsdaten werden entfernt. Die fertige Datei liegt eine Stunde zum Herunterladen bereit und wird dann gelöscht.</p>
      <div className="ui-spalten">
        <div>
          <label className="form-label" htmlFor="kv-vf">Format</label>
          <select id="kv-vf" className="form-select" value={opt.format} disabled={beschaeftigt} onChange={e => setOpt(o => ({ ...o, format: e.target.value }))}>
            <option value="mp4">MP4 (H.264, läuft überall)</option>
            <option value="webm">WebM (VP9, kleiner, langsamer)</option>
          </select>
        </div>
        <div>
          <label className="form-label" htmlFor="kv-vh">Auflösung</label>
          <select id="kv-vh" className="form-select" value={opt.hoehe} disabled={beschaeftigt} onChange={e => setOpt(o => ({ ...o, hoehe: e.target.value }))}>
            <option value="1080">1080p (Full HD)</option>
            <option value="720">720p (Website)</option>
            <option value="480">480p (klein)</option>
            <option value="0">Original lassen</option>
          </select>
        </div>
        <label className="ui-check" style={{ alignSelf: 'end', minHeight: 40 }}>
          <input type="checkbox" checked={opt.ton} disabled={beschaeftigt} onChange={e => setOpt(o => ({ ...o, ton: e.target.checked }))} />
          Ton behalten
        </label>
      </div>
      <Ablage onFiles={f => { setDatei(f[0]); setJob(null); setMsg(null) }} disabled={beschaeftigt} accept="video/*,.mov,.mkv,.mts"
        text={datei ? `${datei.name} (${groesse(datei.size)})` : 'Video hierher ziehen oder auswählen'} hint={`MP4, MOV, MKV, AVI, WebM · höchstens ${status.videoMaxMB >= 1024 ? `${status.videoMaxMB / 1024} GB` : `${status.videoMaxMB} MB`}`} />

      <div className="ui-aktionen">
        <button type="button" className="btn btn-primary" disabled={!datei || beschaeftigt} onClick={start}>Umwandeln</button>
        {beschaeftigt && <button type="button" className="btn btn-secondary" onClick={abbrechen}>Abbrechen</button>}
      </div>

      {hoch !== null && <Fortschritt text="Lädt hoch" wert={hoch} />}
      {job?.status === 'laeuft' && <Fortschritt text="Wandelt um" wert={job.fortschritt} />}
      {job?.status === 'fehler' && <Meldung msg={{ ok: false, text: job.fehler }} />}
      {job?.status === 'fertig' && (
        <div className="ui-aktionen">
          <Tag tone="ok">fertig</Tag>
          <span style={{ fontSize: 15 }}><b>{job.name}</b> · {groesse(job.groesse)}{datei ? ` (vorher ${groesse(datei.size)})` : ''}</span>
          <a className="btn btn-primary" href={`${API}/video/${job.id}/datei`} download={job.name}>Herunterladen</a>
          <button type="button" className="btn btn-secondary" onClick={abbrechen}>Vom Server löschen</button>
        </div>
      )}
      <Meldung msg={msg} />
    </div>
  )
}

function Fortschritt({ text, wert }) {
  return (
    <div>
      <div style={{ fontSize: 15, marginBottom: 6 }}>{text}: <b>{wert} %</b></div>
      <div role="progressbar" aria-label={text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={wert} style={{ height: 10, borderRadius: 5, background: 'var(--bg3)', overflow: 'hidden' }}>
        <div style={{ width: `${wert}%`, height: '100%', background: 'var(--r)', transition: 'width .3s' }} />
      </div>
    </div>
  )
}

export default function Konverter() {
  const [tab, setTab] = useState('bilder')
  const [status, setStatus] = useState(null)
  const laden = useCallback(() => { fetch(`${API}/status`).then(r => r.json()).then(setStatus).catch(() => setStatus({ ffmpeg: false })) }, [])
  useEffect(() => { laden() }, [laden])

  return (
    <div style={{ maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Seitenkopf titel="Konverter" text="Bilder und Videos fürs Web kleiner machen. Die Dateien werden nur umgewandelt und wieder heruntergeladen." />
      <Panel>
        <Tabs items={TABS} value={tab} onChange={setTab} label="Konverter" />
        <div style={{ padding: 18 }}>
          {/* Beide Reiter bleiben eingehängt, damit eine laufende Umwandlung den Reiterwechsel übersteht */}
          <div hidden={tab !== 'bilder'}><Bilder /></div>
          <div hidden={tab !== 'videos'}><Videos status={status} /></div>
        </div>
      </Panel>
    </div>
  )
}
