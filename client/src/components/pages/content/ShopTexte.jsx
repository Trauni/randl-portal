// Texte im Gasshop (Reiter in Inhalte → Gasshop). Leeres Feld = Standardtext (steht grau im Feld). Wirkt sofort (gasshop #285).
import { useState, useEffect, useCallback } from 'react'
import { Panel } from '../../ui'
import { Meldung, Laedt } from './bausteine'

const API = '/api/shop-cms/config'
const KATEGORIEN = ['ALLE', 'HEIZUNG', 'CAMPING', 'GASTRO', 'TECHNIK']

const TEXT_SECTIONS = [
  { title: 'Login', fields: [
    { key: 'loginTitle', label: 'Titel', std: 'Firma Dominik Randl', hint: 'Großer Schriftzug auf der Login-Seite.' },
    { key: 'loginSubtitle', label: 'Untertitel', std: 'Gashandel – Gewerbe, Camper und Haushalter', hint: 'Zeile unter dem Titel.' },
  ] },
  { title: 'Startseite', fields: [
    { key: 'greeting', label: 'Begrüßung', std: 'Guten Tag,', hint: 'Steht über dem Kundennamen.' },
    { key: 'rhythmCardText', label: 'Karte Lieferrhythmus', std: 'Ihre übliche Bestellung regelmäßig liefern lassen.', hint: 'Seitenkarte am PC, solange der Kunde keinen Rhythmus eingerichtet hat.' },
    { key: 'contactCardText', label: 'Karte „Nachricht an uns“', std: 'Frage zur Bestellung, Lieferung oder Rechnung? Wir antworten per E-Mail.', hint: 'Text der Kontakt-Karte (mobil und PC).' },
    { key: 'priceNotice', label: 'Preishinweis', std: 'Alle Preise sind Nettopreise zzgl. gesetzlicher MwSt.', multi: true, hint: 'Unten auf der Startseite, nur sichtbar, wenn Preise eingeblendet sind.' },
    { key: 'priceNoticeExtra', label: 'Hinweis unten', std: 'Ihr Produkt war nicht dabei? Fragen Sie uns gerne – wir können fast alles bestellen.', multi: true, hint: 'Letzter Hinweis unten auf der Startseite (immer sichtbar).' },
  ] },
  { title: 'Bestellung und Kontakt', fields: [
    { key: 'orderSuccessText', label: 'Text nach dem Bestellen', std: 'Wir haben Ihre Bestellung erhalten und werden uns schnellstmöglich darum kümmern. Bei Fragen …', multi: true, hint: 'Bestätigungsseite unter „Ihre Bestellung #… ist bei uns eingegangen“. Zeilenumbrüche werden übernommen.' },
    { key: 'contactIntro', label: 'Einleitung „Nachricht an uns“', std: 'Wir antworten an Ihre hinterlegte E-Mail-Adresse.', multi: true, hint: 'Oben auf der Kontaktseite. Die E-Mail des Kunden wird automatisch angehängt.' },
  ] },
  { title: 'Fußzeile', fields: [
    { key: 'footerCompany', label: 'Firmenname', std: 'Firma Dominik Randl · Gashandel', hint: 'Nach „© Jahr“.' },
    { key: 'imprintUrl', label: 'Link Impressum', std: 'https://randl.group/impressum/', url: true, hint: 'Muss mit https:// beginnen.' },
    { key: 'privacyUrl', label: 'Link Datenschutz', std: 'https://randl.group/datenschutz/', url: true, hint: 'Muss mit https:// beginnen.' },
  ] },
]

export default function ShopTexte() {
  const [config, setConfig] = useState(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [dirty, setDirty] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(API)
      if (!res.ok) throw new Error('Laden fehlgeschlagen')
      setConfig(await res.json()); setDirty(false)
    } catch (e) { setMsg({ ok: false, text: e.message }) }
  }, [])
  useEffect(() => { load() }, [load])

  const update = (key, value) => { setConfig(prev => ({ ...prev, [key]: value })); setDirty(true); setMsg(null) }
  const updateCat = (id, value) => { setConfig(prev => ({ ...prev, categories: { ...prev.categories, [id]: value } })); setDirty(true); setMsg(null) }

  const save = async () => {
    setSaving(true); setMsg(null)
    try {
      const res = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Speichern fehlgeschlagen')
      setMsg({ ok: true, text: 'Gespeichert. Sofort live auf shop.randl.group.' }); setDirty(false)
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    finally { setSaving(false) }
  }

  if (!config) return msg ? <Meldung msg={msg} /> : <Laedt />

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 900 }}>
      <p className="ui-hint">Änderungen sind sofort im Shop sichtbar. Ein leeres Feld zeigt den Standardtext, der grau im Feld steht.</p>

      {TEXT_SECTIONS.map(sec => (
        <Panel key={sec.title} title={sec.title}>
          <div className="ui-panel-body ui-form">
            {sec.fields.map(f => (
              <div key={f.key}>
                <label className="form-label" htmlFor={`st-${f.key}`}>{f.label}</label>
                {f.multi
                  ? <textarea id={`st-${f.key}`} className="form-textarea" rows={3} maxLength={1000} value={config[f.key] || ''} placeholder={f.std} onChange={e => update(f.key, e.target.value)} />
                  : <input id={`st-${f.key}`} className="form-input" type={f.url ? 'url' : 'text'} maxLength={1000} value={config[f.key] || ''} placeholder={f.std} onChange={e => update(f.key, e.target.value)} />}
                <span className="ui-hint" style={{ display: 'block', marginTop: 4 }}>{f.hint}</span>
              </div>
            ))}
          </div>
        </Panel>
      ))}

      <Panel title="Namen der Kategorien">
        <div className="ui-panel-body ui-form ui-spalten">
          {KATEGORIEN.map(id => (
            <div key={id}>
              <label className="form-label" htmlFor={`st-cat-${id}`}>{id}</label>
              <input id={`st-cat-${id}`} className="form-input" value={config.categories?.[id] || ''} placeholder={id} onChange={e => updateCat(id, e.target.value)} />
            </div>
          ))}
        </div>
      </Panel>

      <div className="ui-aktionen" style={{ position: 'sticky', bottom: 0, background: 'var(--bg1)', padding: '10px 0' }}>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !dirty}>{saving ? 'Speichert…' : dirty ? 'Änderungen speichern' : 'Keine Änderungen'}</button>
        <Meldung msg={msg} />
      </div>
    </div>
  )
}
