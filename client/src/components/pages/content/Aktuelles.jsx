// Inhalte → Website randl.group → Aktuelles: Beiträge für randl.group/news/ (#74). Speichern erzeugt die Seiten sofort (src/services/aktuelles.js).
import { useState, useEffect, useRef, useCallback } from 'react'
import { Panel, Tag } from '../../ui'
import AktuellesBilder from './AktuellesBilder'
import { Meldung, Laedt, Dialog } from './bausteine'

const API = '/api/content/aktuelles'
const SITE = 'https://randl.group'
const STATUS = { entwurf: 'Entwurf', veroeffentlicht: 'Veröffentlicht', deaktiviert: 'Deaktiviert' }
// Im Portal heißen die Sparten kurz (Zelt/Gas), auf der Website wie in der Navigation.
const SPARTE_KURZ = { zelt: 'Zelt', maschinenbau: 'Maschinenbau', gas: 'Gas', allgemein: 'Allgemein' }

const counter = (n, max) => <span style={{ float: 'right', fontFamily: 'var(--font-body)', fontSize: 13, fontWeight: 400, color: n > max ? 'var(--r)' : 'var(--text3)' }}>{n}/{max}</span>
const STATUS_TON = { entwurf: 'mute', veroeffentlicht: 'ok', deaktiviert: 'err' }

// Muss zu slugify() in src/services/aktuelles.js passen
function slugify(s) {
  return String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[^\x00-\x7f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}
const heute = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` }
const datumDe = d => (d ? d.split('-').reverse().join('.') : '')
const zeitDe = z => (z ? `${datumDe(z.slice(0, 10))}, ${z.slice(11, 16)} Uhr` : '')
const leer = () => ({ titel: '', slug: '', datum: heute(), sparte: 'zelt', teaser: '', text: '', titelbild: null, galerie: [], status: 'entwurf', veranstaltung: null, startseite: true, startseiteBis: null })
const LEERE_VERANSTALTUNG = { start: '', ende: '', zeiten: '', ort: '', strasse: '', plz: '', stadt: '', url: '' }

async function api(url, opts) {
  const r = await fetch(url, opts)
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || 'Aktion fehlgeschlagen'), { errors: d.errors })
  return d
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// Vorschau in neuem Tab: Formular-POST, damit die Antwort ihre eigene CSP mitbringen kann (lädt Schriften von randl.group)
function vorschau(beitrag, id) {
  const f = document.createElement('form')
  f.method = 'POST'; f.action = `${API}/vorschau`; f.target = '_blank'
  const i = document.createElement('input')
  i.type = 'hidden'; i.name = 'json'; i.value = JSON.stringify({ beitrag, id: id || null })
  f.appendChild(i); document.body.appendChild(f); f.submit(); f.remove()
}

// ── Editor ───────────────────────────────────────────────────────────
function Editor({ id, limits, sparten, onFertig }) {
  const [b, setB] = useState(null)
  const [gespeichert, setGespeichert] = useState(null)   // Stand auf dem Server (für „ungespeichert“-Warnung)
  const [slugFrei, setSlugFrei] = useState(!id)           // Slug folgt dem Titel, bis er von Hand geändert wird
  const [bilder, setBilder] = useState({})                // file → Eintrag (für Vorschaubilder)
  const [wahl, setWahl] = useState(null)                  // 'titelbild' | 'galerie' | 'text'
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const textRef = useRef(null)

  const ladeBilder = useCallback(async () => {
    try { const d = await api(`${API}/bilder`); setBilder(Object.fromEntries(d.bilder.map(x => [x.file, x]))) } catch { /* Auswahl zeigt den Fehler */ }
  }, [])
  useEffect(() => {
    ladeBilder()
    if (!id) { const n = leer(); setB(n); setGespeichert(JSON.stringify(n)); return }
    api(`${API}/${id}`).then(d => {
      const n = { ...leer(), ...d, galerie: d.galerie || [], veranstaltung: d.veranstaltung || null }
      setB(n); setGespeichert(JSON.stringify(n))
    }).catch(e => setMsg({ ok: false, text: e.message }))
  }, [id, ladeBilder])

  const dirty = b && JSON.stringify(b) !== gespeichert
  useEffect(() => {
    if (!dirty) return undefined
    const w = e => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', w)
    return () => window.removeEventListener('beforeunload', w)
  }, [dirty])

  const set = (k, v) => setB(x => ({ ...x, [k]: v }))
  const setV = (k, v) => setB(x => ({ ...x, veranstaltung: { ...x.veranstaltung, [k]: v } }))
  const felder = x => ({ titel: x.titel, slug: x.slug, datum: x.datum, sparte: x.sparte, teaser: x.teaser, text: x.text,
    titelbild: x.titelbild, galerie: x.galerie, status: x.status, veranstaltung: x.veranstaltung,
    startseite: x.startseite !== false, startseiteBis: x.startseiteBis || null })

  function titelGeaendert(v) {
    setB(x => ({ ...x, titel: v, slug: slugFrei ? slugify(v).slice(0, limits.slug) : x.slug }))
  }

  // Toolbar: Markdown um die Auswahl setzen bzw. am Zeilenanfang einfügen
  function einfuegen(vor, nach = '', platzhalter = '') {
    const ta = textRef.current
    if (!ta) return
    const { selectionStart: a, selectionEnd: e, value } = ta
    const mitte = value.slice(a, e) || platzhalter
    const neu = value.slice(0, a) + vor + mitte + nach + value.slice(e)
    set('text', neu)
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(a + vor.length, a + vor.length + mitte.length) })
  }
  function zeile(praefix) {
    const ta = textRef.current
    if (!ta) return
    const { selectionStart: a, value } = ta
    const start = value.lastIndexOf('\n', a - 1) + 1
    set('text', value.slice(0, start) + praefix + value.slice(start))
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(a + praefix.length, a + praefix.length) })
  }
  function link() {
    const url = window.prompt('Link-Ziel (/pfad oder https://…)', 'https://')
    if (url) einfuegen('[', `](${url.trim()})`, 'Link-Text')
  }

  function bildGewaehlt(liste) {
    const art = wahl
    setWahl(null); ladeBilder()
    if (!liste) return
    if (art === 'titelbild') set('titelbild', liste[0]?.file || null)
    else if (art === 'galerie') set('galerie', liste.map(x => x.file))
    else if (art === 'text' && liste[0]) einfuegen(`\n\n![${liste[0].alt || ''}](/news/img/full/${liste[0].file})\n\n`)
  }

  async function speichern(status) {
    setSaving(true); setMsg(null)
    try {
      const body = felder({ ...b, status: status || b.status })
      const d = b.id ? await api(`${API}/${b.id}`, json('PUT', body)) : await api(API, json('POST', body))
      const n = { ...leer(), ...d.beitrag, galerie: d.beitrag.galerie || [] }
      setB(n); setGespeichert(JSON.stringify(n)); setSlugFrei(false)
      const warn = d.build?.warnungen?.length ? ` Hinweis: ${d.build.warnungen.join('; ')}` : ''
      setMsg({ ok: !warn, text: (n.status === 'veroeffentlicht'
        ? `Gespeichert und veröffentlicht: ${n.url}`
        : n.status === 'deaktiviert'
          ? 'Deaktiviert. Der Beitrag ist aus /news/, Übersicht und Sitemap entfernt, die alte Adresse leitet auf /news/ um.'
          : 'Als Entwurf gespeichert. Der Beitrag ist öffentlich nicht sichtbar.') + warn })
    } catch (e) {
      setMsg({ ok: false, text: e.errors?.length ? e.errors.join(' · ') : e.message })
    } finally { setSaving(false) }
  }

  function zurueck() {
    if (dirty && !window.confirm('Es gibt ungespeicherte Änderungen. Trotzdem verlassen?')) return
    onFertig()
  }

  if (!b) return msg ? <Meldung msg={msg} /> : <Laedt />
  const v = b.veranstaltung
  const tb = b.titelbild && bilder[b.titelbild]
  const stand = b.id ? JSON.parse(gespeichert).status : 'entwurf'
  const live = stand === 'veroeffentlicht'
  const abgelaufen = b.startseite !== false && b.startseiteBis && new Date(b.startseiteBis).getTime() <= Date.now()

  return (
    <div style={{ maxWidth: 900, display: 'grid', gap: 14 }}>
      <div className="ui-aktionen">
        <button type="button" className="btn btn-secondary" onClick={zurueck}>← Zur Liste</button>
        <h2 className="ui-panel-title">{b.id ? 'Beitrag bearbeiten' : 'Neuer Beitrag'}</h2>
        <Tag tone={STATUS_TON[stand]}>{STATUS[stand]}</Tag>
        {dirty && <Tag tone="warn">ungespeicherte Änderungen</Tag>}
      </div>

      <Panel title="Titel und Einordnung"><div className="ui-panel-body ui-form">
        <div>
          <label className="form-label" htmlFor="ak-titel">Titel{counter(b.titel.length, limits.titel)}</label>
          <input id="ak-titel" className="form-input" value={b.titel} onChange={e => titelGeaendert(e.target.value)} />
        </div>
        <div>
          <label className="form-label" htmlFor="ak-slug">Adresse (Slug): {SITE}/news/<strong>{b.slug || '…'}</strong>/</label>
          <input id="ak-slug" className="form-input" value={b.slug}
            onChange={e => { setSlugFrei(false); set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-')) }}
            onBlur={() => { if (!b.slug) { setSlugFrei(true); set('slug', slugify(b.titel).slice(0, limits.slug)) } else set('slug', b.slug.replace(/^-+|-+$/g, '')) }} />
          {live && <span className="ui-hint" style={{ display: 'block', marginTop: 4 }}>Der Beitrag ist schon öffentlich. Eine neue Adresse macht alte Links ungültig.</span>}
        </div>
        <div className="ui-spalten">
          <div>
            <label className="form-label" htmlFor="ak-datum">Datum</label>
            <input id="ak-datum" type="date" className="form-input" value={b.datum} onChange={e => set('datum', e.target.value)} />
          </div>
          <div>
            <label className="form-label" htmlFor="ak-sparte">Sparte</label>
            <select id="ak-sparte" className="form-select" value={b.sparte} onChange={e => set('sparte', e.target.value)}>
              {sparten.map(s => <option key={s.id} value={s.id}>{SPARTE_KURZ[s.id] || s.titel}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="form-label" htmlFor="ak-teaser">Teaser (steht in der Übersicht und wird die Beschreibung für Google){counter(b.teaser.length, limits.teaser)}</label>
          <textarea id="ak-teaser" rows={2} className="form-textarea" value={b.teaser} onChange={e => set('teaser', e.target.value)} />
        </div>
      </div></Panel>

      <Panel title="Bild und Text"><div className="ui-panel-body ui-form">
        <div>
          <span className="form-label">Titelbild</span>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            {tb && <img src={tb.thumb} alt={tb.alt} style={{ width: 150, height: 100, objectFit: 'cover', borderRadius: 7, border: '1px solid var(--border)' }} />}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWahl('titelbild')}>{b.titelbild ? 'Anderes Bild wählen' : 'Bild wählen'}</button>
            {b.titelbild && <button type="button" className="btn btn-secondary btn-sm" onClick={() => set('titelbild', null)}>Entfernen</button>}
            {tb && !tb.alt && <span className="ui-hint" style={{ color: 'var(--err-fg)' }}>Alt-Text fehlt (in der Bildauswahl „Text ändern“)</span>}
          </div>
        </div>
        <div>
          <label className="form-label" htmlFor="ak-text">Text{counter(b.text.length, limits.text)}</label>
          <div role="toolbar" aria-label="Formatierung" className="ui-aktionen" style={{ gap: 6, marginBottom: 6 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => zeile('## ')}>Überschrift</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => zeile('### ')}>Zwischenüberschrift</button>
            <button type="button" className="btn btn-secondary btn-sm" style={{ fontWeight: 700 }} onClick={() => einfuegen('**', '**', 'fett')}>Fett</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => zeile('- ')}>Liste</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={link}>Link</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWahl('text')}>Bild</button>
          </div>
          <textarea id="ak-text" ref={textRef} rows={18} className="form-textarea" style={{ fontFamily: 'DM Mono, ui-monospace, Menlo, monospace', fontSize: 14, lineHeight: 1.55 }}
            value={b.text} onChange={e => set('text', e.target.value)} />
          <span className="ui-hint">Absätze durch eine Leerzeile trennen. ## Überschrift · **fett** · - Listenpunkt · [Text](Link). HTML wird nicht übernommen.</span>
        </div>
        <div>
          <span className="form-label">Bildergalerie (optional, {b.galerie.length} Bild{b.galerie.length === 1 ? '' : 'er'})</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {b.galerie.map(f => bilder[f] && (
              <span key={f} style={{ position: 'relative' }}>
                <img src={bilder[f].thumb} alt={bilder[f].alt} style={{ width: 84, height: 64, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)', display: 'block' }} />
                <button type="button" aria-label={`${bilder[f].alt || 'Bild'} aus der Galerie nehmen`} onClick={() => set('galerie', b.galerie.filter(x => x !== f))}
                  style={{ position: 'absolute', top: 2, right: 2, width: 20, height: 20, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,.7)', color: '#fff', cursor: 'pointer', fontSize: 12, lineHeight: '20px', padding: 0 }}>×</button>
              </span>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWahl('galerie')}>{b.galerie.length ? 'Auswahl ändern' : 'Bilder wählen'}</button>
          </div>
        </div>
      </div></Panel>

      <Panel title="Veranstaltung"><div className="ui-panel-body ui-form">
        <label className="ui-check">
          <input type="checkbox" checked={!!v} onChange={e => set('veranstaltung', e.target.checked ? { ...LEERE_VERANSTALTUNG } : null)} />
          Der Beitrag kündigt eine Veranstaltung an (Messe, Tag der offenen Tür …)
        </label>
        {v && (
          <>
            <div className="ui-spalten">
              <div><label className="form-label" htmlFor="ak-vs">Start</label><input id="ak-vs" type="datetime-local" className="form-input" value={v.start || ''} onChange={e => setV('start', e.target.value)} /></div>
              <div><label className="form-label" htmlFor="ak-ve">Ende</label><input id="ak-ve" type="datetime-local" className="form-input" value={v.ende || ''} onChange={e => setV('ende', e.target.value)} /></div>
              <div><label className="form-label" htmlFor="ak-vz">Öffnungszeiten als Text (optional)</label><input id="ak-vz" className="form-input" value={v.zeiten || ''} placeholder="z. B. Täglich 10–17 Uhr" onChange={e => setV('zeiten', e.target.value)} /></div>
            </div>
            <div className="ui-spalten">
              <div><label className="form-label" htmlFor="ak-vo">Ort (Name)</label><input id="ak-vo" className="form-input" value={v.ort || ''} placeholder="z. B. KU'KO Rosenheim" onChange={e => setV('ort', e.target.value)} /></div>
              <div><label className="form-label" htmlFor="ak-vstr">Straße und Hausnummer</label><input id="ak-vstr" className="form-input" value={v.strasse || ''} onChange={e => setV('strasse', e.target.value)} /></div>
              <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: 8 }}>
                <div><label className="form-label" htmlFor="ak-vp">PLZ</label><input id="ak-vp" className="form-input" value={v.plz || ''} onChange={e => setV('plz', e.target.value)} /></div>
                <div><label className="form-label" htmlFor="ak-vst">Stadt</label><input id="ak-vst" className="form-input" value={v.stadt || ''} onChange={e => setV('stadt', e.target.value)} /></div>
              </div>
            </div>
            <div><label className="form-label" htmlFor="ak-vu">Link zur Veranstaltung (optional, https://…)</label><input id="ak-vu" className="form-input" value={v.url || ''} onChange={e => setV('url', e.target.value)} /></div>
            <span className="ui-hint">Google kann die Veranstaltung damit mit Datum und Ort in der Suche zeigen. Nach dem Termin bleibt der Beitrag als Rückblick stehen.</span>
          </>
        )}
      </div></Panel>

      <Panel title="Startseite"><div className="ui-panel-body ui-form">
        <label className="ui-check">
          <input type="checkbox" checked={b.startseite !== false} onChange={e => set('startseite', e.target.checked)} />
          Auf Startseite zeigen (Teaser auf der Startseite und der Sparten-Seite, Kachel oben auf der Startseite)
        </label>
        {b.startseite !== false && (
          <div style={{ maxWidth: 280 }}>
            <label className="form-label" htmlFor="ak-bis">Auf Startseite bis (optional)</label>
            <input id="ak-bis" type="datetime-local" className="form-input" value={b.startseiteBis || ''} onChange={e => set('startseiteBis', e.target.value || null)} />
          </div>
        )}
        <span className="ui-hint" style={abgelaufen ? { color: 'var(--err-fg)' } : undefined}>
          {abgelaufen ? 'Das Datum ist erreicht: Der Teaser wird nicht mehr gezeigt. ' : ''}
          Danach verschwindet nur der Teaser, pünktlich und ohne neues Speichern. Der Beitrag bleibt unter /news/ stehen, bis er deaktiviert wird.
        </span>
      </div></Panel>

      <div className="ui-aktionen">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => speichern('veroeffentlicht')}>
          {saving ? 'Speichert…' : live ? 'Speichern' : stand === 'deaktiviert' ? 'Reaktivieren' : 'Veröffentlichen'}
        </button>
        {live
          ? <button type="button" className="btn btn-secondary" disabled={saving}
              onClick={() => { if (window.confirm('Beitrag deaktivieren? Er verschwindet aus /news/, Übersicht und Sitemap. Die Adresse leitet dann auf /news/ um. Reaktivieren ist jederzeit möglich.')) speichern('deaktiviert') }}>Deaktivieren</button>
          : <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => speichern(stand === 'deaktiviert' ? 'deaktiviert' : 'entwurf')}>
              {stand === 'deaktiviert' ? 'Speichern (bleibt deaktiviert)' : 'Als Entwurf speichern'}
            </button>}
        <button type="button" className="btn btn-secondary" onClick={() => vorschau(felder(b), b.id)}>Vorschau</button>
        {live && <a href={b.url} target="_blank" rel="noopener noreferrer" className="ui-link">Auf der Website ansehen ↗</a>}
      </div>
      <p className="ui-hint">Speichern erzeugt die Seite sofort. Übersicht, Teaser und Sitemap werden mit aktualisiert. Bis alle Besucher die neue Fassung sehen, kann es wenige Minuten dauern.</p>
      <Meldung msg={msg} />

      {wahl && (
        <Dialog breite={980} titel={wahl === 'galerie' ? 'Bilder für die Galerie wählen' : wahl === 'titelbild' ? 'Titelbild wählen' : 'Bild in den Text einfügen'} onClose={() => bildGewaehlt(null)}>
          <AktuellesBilder auswahl={{ mehrfach: wahl === 'galerie', gewaehlt: wahl === 'galerie' ? b.galerie : wahl === 'titelbild' && b.titelbild ? [b.titelbild] : [], onWahl: bildGewaehlt }} />
        </Dialog>
      )}
    </div>
  )
}

// ── Liste ────────────────────────────────────────────────────────────
export default function Aktuelles() {
  const [data, setData] = useState(null)
  const [offen, setOffen] = useState(undefined)     // undefined = Liste, null = neu, sonst Beitrags-ID
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api(API)) } catch (e) { setMsg({ ok: false, text: e.message }) }
  }, [])
  useEffect(() => { load() }, [load])

  async function loeschen(b) {
    if (!window.confirm(`Beitrag „${b.titel}“ endgültig löschen? Das lässt sich nicht rückgängig machen.${b.status === 'veroeffentlicht' ? ' Die Seite verschwindet sofort von der Website und aus der Sitemap, die Adresse leitet danach auf /news/ um.' : ''} Zum vorübergehenden Abschalten gibt es „Deaktivieren“.`)) return
    setBusy(true); setMsg(null)
    try { await api(`${API}/${b.id}`, { method: 'DELETE' }); setMsg({ ok: true, text: `„${b.titel}“ gelöscht.` }); await load() }
    catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setBusy(false) }
  }
  async function aendern(b, aenderung, text) {
    setBusy(true); setMsg(null)
    try {
      const d = await api(`${API}/${b.id}`, json('PATCH', aenderung))
      const warn = d.build?.warnungen?.length ? ` Hinweis: ${d.build.warnungen.join('; ')}` : ''
      setMsg({ ok: !warn, text: text + warn }); await load()
    } catch (e) { setMsg({ ok: false, text: e.errors?.length ? e.errors.join(' · ') : e.message }) }
    finally { setBusy(false) }
  }
  function deaktivieren(b) {
    if (!window.confirm(`Beitrag „${b.titel}“ deaktivieren? Er verschwindet aus /news/, Übersicht und Sitemap, die Adresse leitet auf /news/ um. Reaktivieren ist jederzeit möglich.`)) return
    aendern(b, { status: 'deaktiviert' }, `„${b.titel}“ ist deaktiviert.`)
  }
  async function vorschauAus(b) {
    try { const d = await api(`${API}/${b.id}`); vorschau(d, b.id) } catch (e) { setMsg({ ok: false, text: e.message }) }
  }

  if (offen !== undefined && data) {
    return <Editor key={offen || 'neu'} id={offen} limits={data.limits} sparten={data.sparten} onFertig={() => { setOffen(undefined); load() }} />
  }
  if (!data) return msg ? <Meldung msg={msg} /> : <Laedt />

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="ui-aktionen">
        <p className="ui-hint" style={{ marginRight: 'auto', maxWidth: 720 }}>Beiträge unter <a href={`${SITE}/news/`} target="_blank" rel="noopener noreferrer" className="ui-link">randl.group/news/</a>: neue Zelte und Pakete, Messen, Referenz-Aufbauten.</p>
        <button type="button" className="btn btn-primary" onClick={() => setOffen(null)}>Neuer Beitrag</button>
      </div>

      <Meldung msg={msg} />

      {!data.beitraege.length ? (
        <p className="ui-hint">Noch kein Beitrag. Mit „Neuer Beitrag“ legst du den ersten an.</p>
      ) : (
        <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-card)' }}>
          <table className="ui-table" style={{ minWidth: 760 }}>
            <thead><tr><th>Titel</th><th>Sparte</th><th>Datum</th><th>Status</th><th className="r">Aktionen</th></tr></thead>
            <tbody>
              {data.beitraege.map(b => (
                <tr key={b.id}>
                  <td>
                    <button type="button" onClick={() => setOffen(b.id)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--text1)', font: 'inherit', fontWeight: 700, cursor: 'pointer', textAlign: 'left' }}>{b.titel}</button>
                    <div className="ui-table-sub">/news/{b.slug}/{b.veranstaltung ? ' · Veranstaltung' : ''}</div>
                    {b.status === 'veroeffentlicht' && (
                      <div style={{ marginTop: 4 }}>
                        <Tag tone={b.startseiteStand === 'abgelaufen' ? 'err' : b.startseiteStand === 'an' ? 'ok' : 'mute'}>
                          {b.startseiteStand === 'aus' ? 'nicht auf Startseite'
                            : b.startseiteStand === 'abgelaufen' ? `Startseite abgelaufen (${zeitDe(b.startseiteBis)})`
                            : b.startseiteBis ? `Startseite bis ${zeitDe(b.startseiteBis)}` : 'auf Startseite'}
                        </Tag>
                      </div>
                    )}
                  </td>
                  <td>{SPARTE_KURZ[b.sparte] || b.sparte}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{datumDe(b.datum)}</td>
                  <td><Tag tone={STATUS_TON[b.status]}>{STATUS[b.status]}</Tag></td>
                  <td>
                    <div className="ui-aktionen" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOffen(b.id)}>Bearbeiten</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => vorschauAus(b)}>Vorschau</button>
                    {b.status === 'veroeffentlicht' && b.startseiteStand === 'an' && <><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => aendern(b, { startseite: false }, `„${b.titel}“ ist von der Startseite genommen. Der Beitrag bleibt unter /news/.`)}>Von Startseite nehmen</button></>}
                    {b.status === 'veroeffentlicht' && <><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => deaktivieren(b)}>Deaktivieren</button></>}
                    {b.status === 'deaktiviert' && <><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => aendern(b, { status: 'veroeffentlicht' }, `„${b.titel}“ ist wieder veröffentlicht.`)}>Reaktivieren</button></>}
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => loeschen(b)}>Löschen</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="ui-hint">Entwürfe und deaktivierte Beiträge sind öffentlich nicht sichtbar. „Von Startseite nehmen“ entfernt nur die Teaser, der Beitrag bleibt unter /news/. Bilder verwaltest du im Reiter „Bilder“ unter „Aktuelles“ oder direkt im Beitrag.</p>
    </div>
  )
}
