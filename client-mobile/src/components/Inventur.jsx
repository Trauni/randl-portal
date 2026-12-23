import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'

// #682 PR 7: Inventur am Handy für jeden Lagerort (Recht lager.inventur).
// je Artikel gezählt, bei Außenlagern „davon reserviert“, „nachliefern“ live. Gebucht wird nur die Differenz.
// Suchfeld: filtert die Liste und fügt jeden Artikel mit Bestand hinzu, der an diesem Ort noch nicht steht (Soll 0).

const ZUSTAND = { voll: 'Voll', leer: 'Leergut', stueck: 'Stück', defekt: 'Defekt' }
const MIT_BESTAND = ['lager', 'aussenlager', 'fahrzeug']
const basis = (typ) => (typ === 'F' ? 'voll' : typ === 'P' ? 'leer' : 'stueck')
const zahl = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')))
const nachliefern = (mindest, gezaehlt, reserviert) => (mindest == null || gezaehlt == null ? null : Math.max(0, mindest - (gezaehlt - (reserviert || 0))))

const holen = async (pfad, opt = {}) => {
  const r = await fetch(`/api/wawi${pfad}`, { credentials: 'include', ...opt })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`)
  return d
}

export default function Inventur({ startOrtId = null, titel = 'Inventur' }) {
  const [orte, setOrte] = useState(null)
  const [ortId, setOrtId] = useState(startOrtId ? String(startOrtId) : '')
  const [zeilen, setZeilen] = useState(null)
  const [werte, setWerte] = useState({})
  const [notiz, setNotiz] = useState('')
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState('')
  const [fertig, setFertig] = useState(null)
  const [runde, setRunde] = useState(0)
  const [stamm, setStamm] = useState([])
  const [suche, setSuche] = useState('')

  useEffect(() => {
    holen('/orte').then((d) => {
      const o = d.orte.filter((x) => x.aktiv && MIT_BESTAND.includes(x.art))
      setOrte(o)
      setOrtId((alt) => alt || (o.length === 1 ? String(o[0].id) : ''))
    }).catch((e) => setFehler(e.message))
  }, [])

  useEffect(() => {
    holen('/artikel').then((d) => setStamm(d.artikel.filter((a) => a.aktiv))).catch(() => {})
  }, [])

  useEffect(() => {
    if (!ortId) return
    setZeilen(null); setWerte({}); setFehler(''); setSuche('')
    holen(`/inventur/vorlage?ort=${ortId}`).then((d) => {
      setZeilen(d.zeilen)
      setWerte(Object.fromEntries(d.zeilen.filter((z) => z.reserviert != null).map((z) => [z.artikel_nr, { reserviert: String(z.reserviert) }])))
    }).catch((e) => setFehler(e.message))
  }, [ortId, runde])

  const ort = orte?.find((o) => String(o.id) === ortId)
  const mitReserviert = ort?.art === 'aussenlager'
  const setW = (nr, f, v) => setWerte((w) => ({ ...w, [nr]: { ...w[nr], [f]: v } }))
  const gezaehlt = (zeilen || []).filter((z) => z.zustaende.some((s) => (werte[z.artikel_nr]?.[s] ?? '') !== ''))
  const nachJe = (z) => nachliefern(z.mindest, zahl(werte[z.artikel_nr]?.[basis(z.typ)]), zahl(werte[z.artikel_nr]?.reserviert))
  const offen = gezaehlt.map((z) => ({ z, n: nachJe(z) })).filter((x) => x.n > 0)
  const summe = offen.reduce((s, x) => s + x.n, 0)
  const q = suche.trim().toLowerCase()
  const passt = (a) => !q || `${a.artikel_nr} ${a.bezeichnung} ${a.gasart || ''}`.toLowerCase().includes(q)
  const imZaehlen = new Set((zeilen || []).map((z) => z.artikel_nr))
  const zumHinzufuegen = q ? stamm.filter((a) => !imZaehlen.has(a.artikel_nr) && passt(a)).slice(0, 15) : []
  const hinzufuegen = (a) => {
    setZeilen((zs) => [{ artikel_id: a.id, artikel_nr: a.artikel_nr, bezeichnung: a.bezeichnung, typ: a.typ, gasart: a.gasart, zustaende: a.zustaende, defektMoeglich: a.defektMoeglich, soll: { voll: 0, leer: 0, stueck: 0, defekt: 0 }, mindest: null, reserviert: null }, ...zs])
    setSuche('')
  }

  // Feld „Defekt“ nur auf Wunsch, die Karte bleibt sonst kurz (#734)
  const defektDazu = (nr) => setZeilen((zs) => zs.map((z) => (z.artikel_nr === nr ? { ...z, zustaende: [...z.zustaende, 'defekt'] } : z)))

  const buchen = async () => {
    setBusy(true); setFehler('')
    try {
      const positionen = gezaehlt.map((z) => {
        const w = werte[z.artikel_nr] || {}
        const p = { artikelNr: z.artikel_nr }
        for (const s of z.zustaende) if ((w[s] ?? '') !== '') p[s] = w[s]
        if (mitReserviert && (w.reserviert ?? '') !== '') p.reserviert = w.reserviert
        return p
      })
      const d = await holen('/buchungen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ art: 'inventur', lagerOrtId: Number(ortId), notiz, gezaehlt: positionen }) })
      setFertig({ differenzen: d.zeilen.length, offen: offen.map((x) => `${x.z.bezeichnung}: ${x.n}`), summe })
    } catch (e) { setFehler(e.message) } finally { setBusy(false) }
  }

  if (fertig) {
    return (
      <section>
        <h2 className="page-title">Inventur gebucht</h2>
        <div className="card feld-abstand">
          <strong>Nachliefern: {fertig.summe}</strong>
          {fertig.offen.length ? <ul>{fertig.offen.map((t) => <li key={t}>{t}</li>)}</ul> : <span className="card-sub">Nichts nachzuliefern.</span>}
          <span className="card-sub">{fertig.differenzen} {fertig.differenzen === 1 ? 'Differenz' : 'Differenzen'} zum Bestand gebucht. Bestellen am PC unter Warenwirtschaft → Bestellvorschlag.</span>
        </div>
        <button type="button" className="submit-order-btn" onClick={() => { setFertig(null); setNotiz(''); setRunde((r) => r + 1) }}>Neue Zählung</button>
      </section>
    )
  }

  return (
    <section>
      <h2 className="page-title">{titel}</h2>
      {fehler && <p className="error">{fehler}</p>}
      {!orte && !fehler && <p className="hint">Lädt…</p>}
      {orte && (
        <label className="note-label">Lagerort
          <select value={ortId} onChange={(e) => setOrtId(e.target.value)}>
            <option value="">– wählen –</option>
            {orte.map((o) => <option key={o.id} value={o.id}>{o.name}{o.gezaehlt_am ? '' : ' (nicht gezählt)'}</option>)}
          </select>
        </label>
      )}
      {ortId && !zeilen && !fehler && <p className="hint">Lädt…</p>}
      {zeilen && (
        <>
          {summe > 0 && <div className="card feld-abstand"><strong>Nachliefern: {summe}</strong><span className="card-sub">{offen.map((x) => `${x.z.bezeichnung}: ${x.n}`).join(' · ')}</span></div>}
          <p className="hint">Nur Eingetragenes wird gezählt; leer bleibt, wie es ist. Fehlt ein Artikel, oben suchen und hinzufügen.</p>
          <input type="search" className="feld feld-abstand" placeholder="Artikel suchen (Name, Nummer, Gasart)" value={suche} onChange={(e) => setSuche(e.target.value)} />
          {zumHinzufuegen.length > 0 && (
            <ul className="card-list">
              {zumHinzufuegen.map((a) => (
                <li key={a.artikel_nr} className="card">
                  <button type="button" className="link-btn" onClick={() => hinzufuegen(a)}>
                    <Plus size={16} /><span>{a.bezeichnung}<span className="card-sub"> · {a.artikel_nr}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {q && !zumHinzufuegen.length && !zeilen.some(passt) && <p className="hint">Kein Artikel mit Bestand gefunden.</p>}
          <ul className="card-list">
            {zeilen.filter(passt).map((z) => {
              const w = werte[z.artikel_nr] || {}
              const n = nachJe(z)
              return (
                <li key={z.artikel_nr} className="card">
                  <span>{z.bezeichnung}</span>
                  <span className="card-sub">{z.artikel_nr}{z.mindest != null ? ` · Mindestbestand ${z.mindest}` : ''}</span>
                  <div className="qty-row">
                    {z.zustaende.map((s) => (
                      <label key={s}>{z.zustaende.length > 1 || s !== basis(z.typ) ? ZUSTAND[s] : 'Gezählt'}
                        <input type="number" min="0" inputMode="decimal" className="qty-input" value={w[s] ?? ''} placeholder={String(z.soll[s] || 0)}
                          onChange={(e) => setW(z.artikel_nr, s, e.target.value)} />
                      </label>
                    ))}
                    {mitReserviert && (
                      <label>Reserviert
                        <input type="number" min="0" inputMode="decimal" className="qty-input" value={w.reserviert ?? ''} onChange={(e) => setW(z.artikel_nr, 'reserviert', e.target.value)} />
                      </label>
                    )}
                  </div>
                  {z.defektMoeglich && !z.zustaende.includes('defekt') && (
                    <button type="button" className="link-btn" onClick={() => defektDazu(z.artikel_nr)}><Plus size={16} /><span>Defekte zählen</span></button>
                  )}
                  {n != null && <span className={`card-sub${n > 0 ? ' wert-warn' : ''}`}>Nachliefern: {n}</span>}
                </li>
              )
            })}
            {!zeilen.length && <li className="card-empty">An diesem Ort ist noch nichts gebucht und keine Schwelle gesetzt. Oben Artikel suchen und hinzufügen.</li>}
          </ul>
          <label className="note-label">Notiz
            <textarea value={notiz} maxLength={500} onChange={(e) => setNotiz(e.target.value)} rows={2} />
          </label>
          <button type="button" className="submit-order-btn" disabled={busy || !gezaehlt.length} onClick={buchen}>
            {busy ? 'Buche…' : `Inventur buchen (${gezaehlt.length})`}
          </button>
        </>
      )}
    </section>
  )
}
