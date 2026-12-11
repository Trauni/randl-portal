import { useEffect, useMemo, useState } from 'react'
import { PackageMinus, Search, Plus, Minus, Check } from 'lucide-react'

// #682 PR 6: Eigenverbrauch am Handy in drei Schritten – Bereich, Artikel, buchen.
// Gebucht wird auf die angemeldete Person (POST /api/wawi/buchungen, Recht lager.entnahme).

const BEREICHE = { zeltverleih: 'Zeltverleih', maschinenbau: 'Maschinenbau', gashandel: 'Gashandel', verwaltung: 'Verwaltung' }
const MIT_BESTAND = ['lager', 'aussenlager']
const MERKER = 'randl.entnahme.bereich'

const holen = async (pfad, opt = {}) => {
  const r = await fetch(`/api/wawi${pfad}`, { credentials: 'include', ...opt })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`)
  return d
}

function Zaehler({ wert, onChange }) {
  return (
    <div className="qty-row" style={{ marginTop: 0, marginLeft: 'auto' }}>
      <button type="button" className="btn-secondary" aria-label="weniger" style={{ minWidth: 44, minHeight: 44, borderRadius: 10 }} onClick={() => onChange(Math.max(0, wert - 1))}><Minus size={16} /></button>
      <span style={{ minWidth: 28, textAlign: 'center', fontWeight: 600 }}>{wert}</span>
      <button type="button" className="btn-primary" aria-label="mehr" style={{ minWidth: 44, minHeight: 44, borderRadius: 10, border: 'none' }} onClick={() => onChange(wert + 1)}><Plus size={16} /></button>
    </div>
  )
}

export default function Entnahme({ user }) {
  const [status, setStatus] = useState(null)
  const [artikel, setArtikel] = useState([])
  const [orte, setOrte] = useState([])
  const [bereich, setBereich] = useState(() => localStorage.getItem(MERKER) || '')
  const [oft, setOft] = useState([])
  const [suche, setSuche] = useState('')
  const [mengen, setMengen] = useState({})
  const [zweck, setZweck] = useState('')
  const [ortId, setOrtId] = useState('')
  const [leerZurueck, setLeerZurueck] = useState(true)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState('')
  const [fertig, setFertig] = useState(null)

  useEffect(() => {
    Promise.all([holen('/status'), holen('/artikel'), holen('/orte')])
      .then(([s, a, o]) => {
        setStatus(s)
        setArtikel(a.artikel.filter((x) => x.aktiv))
        const lager = o.orte.filter((x) => x.aktiv && MIT_BESTAND.includes(x.art) && x.gezaehlt_am)
        setOrte(lager)
        setOrtId(String(lager.some((x) => x.id === s.standardLagerId) ? s.standardLagerId : lager[0]?.id || ''))
      })
      .catch((e) => setFehler(e.message))
  }, [])

  useEffect(() => {
    if (!bereich || !status?.aktiv) return
    holen(`/entnahme?bereich=${bereich}`).then((d) => setOft(d.oft)).catch(() => setOft([]))
  }, [bereich, status?.aktiv])

  const nachNr = useMemo(() => Object.fromEntries(artikel.map((a) => [a.artikel_nr, a])), [artikel])
  const treffer = useMemo(() => {
    const q = suche.trim().toLowerCase()
    if (q.length < 2) return []
    return artikel.filter((a) => a.artikel_nr.toLowerCase().includes(q) || String(a.bezeichnung || '').toLowerCase().includes(q)).slice(0, 20)
  }, [suche, artikel])
  const gewaehlt = Object.entries(mengen).filter(([, m]) => m > 0)
  const mitFlasche = gewaehlt.some(([nr]) => nachNr[nr]?.typ === 'F')
  const setMenge = (nr, m) => setMengen((x) => ({ ...x, [nr]: m }))
  const waehleBereich = (b) => { setBereich(b); localStorage.setItem(MERKER, b) }

  const buchen = async () => {
    setBusy(true); setFehler('')
    try {
      const positionen = gewaehlt.map(([nr, m]) => ({ artikelNr: nr, menge1: m, menge2: leerZurueck && nachNr[nr]?.typ === 'F' ? m : 0 }))
      await holen('/buchungen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ art: 'eigenverbrauch', lagerOrtId: Number(ortId), bereich, zweck, positionen }) })
      setFertig({ zeilen: gewaehlt.map(([nr, m]) => `${m} × ${nachNr[nr]?.bezeichnung || nr}`), ort: orte.find((o) => String(o.id) === ortId)?.name })
    } catch (e) { setFehler(e.message) } finally { setBusy(false) }
  }
  const nochmal = () => { setFertig(null); setMengen({}); setZweck(''); setSuche('') }

  const zeile = (nr, extra) => {
    const a = nachNr[nr]
    if (!a) return null
    return (
      <li key={nr} className="card" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <span style={{ flex: 1, minWidth: 0 }}>{a.bezeichnung}<span className="card-sub" style={{ display: 'block' }}>{a.artikel_nr}{extra ? ` · ${extra}` : ''}</span></span>
        <Zaehler wert={mengen[nr] || 0} onChange={(m) => setMenge(nr, m)} />
      </li>
    )
  }

  if (fehler && !status) return <section><p className="error">{fehler}</p></section>
  if (!status) return <section><p className="hint">Lädt…</p></section>
  if (!status.aktiv) return <section><p className="hint">Die Warenwirtschaft ist ausgeschaltet.</p></section>
  if (!status.rechte?.entnahme) return <section><p className="hint">Keine Berechtigung für Entnahmen.</p></section>

  if (fertig) {
    return (
      <section>
        <h2 className="section-title"><Check size={17} />Entnahme gebucht</h2>
        <div className="card">
          <span>Für {BEREICHE[bereich]}{fertig.ort ? `, aus ${fertig.ort}` : ''}</span>
          <ul>{fertig.zeilen.map((z) => <li key={z}>{z}</li>)}</ul>
          <span className="card-sub">Gebucht auf {user?.fullName || user?.username || 'dich'}.</span>
        </div>
        <button type="button" className="submit-order-btn" onClick={nochmal}>Weitere Entnahme</button>
      </section>
    )
  }

  return (
    <section>
      <h2 className="section-title"><PackageMinus size={17} />Entnahme</h2>

      <p className="hint" style={{ fontWeight: 600 }}>1 · Für welchen Bereich?</p>
      <div className="aktionen-grid">
        {Object.entries(BEREICHE).map(([id, name]) => (
          <button key={id} type="button" className="aktion-kachel" aria-pressed={bereich === id}
            style={bereich === id ? { outline: '3px solid var(--randl-red)', outlineOffset: -3 } : undefined}
            onClick={() => waehleBereich(id)}>
            <span>{name}</span>
          </button>
        ))}
      </div>

      {bereich && (
        <>
          <p className="hint" style={{ fontWeight: 600, marginTop: 16 }}>2 · Was nimmst du?</p>
          {oft.length > 0 && (
            <>
              <p className="hint">Oft entnommen von {BEREICHE[bereich]}</p>
              <ul className="card-list">{oft.map((o) => zeile(o.artikel_nr))}</ul>
            </>
          )}
          <div className="search-box">
            <Search size={16} />
            <input placeholder="Artikel suchen (Name, Nummer)…" value={suche} onChange={(e) => setSuche(e.target.value)} />
          </div>
          <ul className="card-list">{treffer.filter((a) => !oft.some((o) => o.artikel_nr === a.artikel_nr)).map((a) => zeile(a.artikel_nr))}</ul>
          {gewaehlt.some(([nr]) => !oft.some((o) => o.artikel_nr === nr) && !treffer.some((a) => a.artikel_nr === nr)) && (
            <ul className="card-list">{gewaehlt.filter(([nr]) => !oft.some((o) => o.artikel_nr === nr) && !treffer.some((a) => a.artikel_nr === nr)).map(([nr]) => zeile(nr, 'gewählt'))}</ul>
          )}
        </>
      )}

      {bereich && gewaehlt.length > 0 && (
        <>
          <p className="hint" style={{ fontWeight: 600, marginTop: 16 }}>3 · Buchen</p>
          <div className="card" style={{ gap: 10 }}>
            <label className="note-label">Wofür?
              <input className="qty-input" style={{ width: '100%' }} value={zweck} maxLength={200} placeholder="z. B. Heizung Fest Prien" onChange={(e) => setZweck(e.target.value)} />
            </label>
            {orte.length > 1 && (
              <label className="note-label">Aus welchem Lager?
                <select className="qty-input" style={{ width: '100%' }} value={ortId} onChange={(e) => setOrtId(e.target.value)}>
                  {orte.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </label>
            )}
            {mitFlasche && (
              <label className="schalter" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44 }}>
                <span>Leere Flasche gleich zurückgestellt</span>
                <input type="checkbox" role="switch" checked={leerZurueck} onChange={(e) => setLeerZurueck(e.target.checked)} />
              </label>
            )}
          </div>
          {!orte.length && <p className="error">Kein gezähltes Lager. Bitte im Büro melden.</p>}
          {fehler && <p className="error">{fehler}</p>}
          <button type="button" className="submit-order-btn" disabled={busy || !ortId} onClick={buchen}>
            {busy ? 'Buche…' : `Entnahme buchen (${gewaehlt.reduce((s, [, m]) => s + m, 0)})`}
          </button>
        </>
      )}
    </section>
  )
}
