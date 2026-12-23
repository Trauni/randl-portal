// Inhalte → Übersicht (#676): Kennzahlen, „Zu erledigen“ und die letzten Änderungen für Website und Gasshop.
// Liest nur vorhandene Schnittstellen und rechnet im Browser; fällt eine Quelle aus, bleibt der Rest stehen.
import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Panel } from '../../ui'
import { Seitenkopf, Laedt, Meldung, zeitDe } from './bausteine'
import { hinweisStand } from './Hinweisbalken'

const TAG = 24 * 60 * 60 * 1000
const QUELLEN = {
  beitraege: '/api/content/aktuelles',
  hinweis: '/api/content/hinweis',
  galerie: '/api/content/galerie/list',
  newsBilder: '/api/content/aktuelles/bilder',
  seiten: '/api/content/cms/pages',
}
const NAMEN = { beitraege: 'Aktuelles', hinweis: 'Hinweisbalken', galerie: 'Kundengalerie', newsBilder: 'Bilder für Aktuelles', seiten: 'Seiten' }
const n = (zahl, eins, viele) => `${zahl} ${zahl === 1 ? eins : viele}`

// Aus den Rohdaten die Aufgaben ableiten. Eigene Funktion, damit die Regeln an einer Stelle stehen.
export function aufgaben(d, jetzt = Date.now()) {
  const liste = []
  const neu = (ton, text, ziel, tun) => liste.push({ ton, text, ziel, tun })
  const h = d.hinweis
  if (h?.enabled && h.endAt) {
    const ende = Date.parse(h.endAt)
    if (ende <= jetzt) neu('err', 'Der Hinweisbalken ist eingeschaltet, aber abgelaufen. Auf der Website ist er nicht mehr zu sehen.', '/content/website/hinweis', 'ausschalten oder verlängern')
    else if (ende - jetzt < 3 * TAG) neu('warn', `Der Hinweisbalken läuft am ${zeitDe(h.endAt)} aus.`, '/content/website/hinweis', 'ansehen')
  }
  const b = d.beitraege?.beitraege || []
  const abgelaufen = b.filter(x => x.status === 'veroeffentlicht' && x.startseiteStand === 'abgelaufen')
  if (abgelaufen.length) neu('warn', `${n(abgelaufen.length, 'Beitrag ist', 'Beiträge sind')} auf der Startseite abgelaufen: ${abgelaufen.map(x => x.titel).slice(0, 2).join(', ')}${abgelaufen.length > 2 ? ' …' : ''}`, '/content/website/aktuelles', 'ansehen')
  const alt = b.filter(x => x.status === 'entwurf' && x.geaendert && jetzt - Date.parse(x.geaendert) > 7 * TAG)
  if (alt.length) neu('warn', `${n(alt.length, 'Entwurf liegt', 'Entwürfe liegen')} seit über einer Woche: ${alt.map(x => x.titel).slice(0, 2).join(', ')}${alt.length > 2 ? ' …' : ''}`, '/content/website/aktuelles', 'fertig machen')
  const ohneBild = b.filter(x => x.status === 'veroeffentlicht' && !x.titelbild)
  if (ohneBild.length) neu('warn', `${n(ohneBild.length, 'veröffentlichter Beitrag hat', 'veröffentlichte Beiträge haben')} kein Titelbild.`, '/content/website/aktuelles', 'ergänzen')
  const ohneAlt = (d.newsBilder?.bilder || []).filter(x => !x.alt && x.verwendet?.length)
  if (ohneAlt.length) neu('warn', `${n(ohneAlt.length, 'verwendetes Bild hat', 'verwendete Bilder haben')} keine Bildbeschreibung (Alt-Text).`, '/content/website/bilder', 'ergänzen')
  const g = d.galerie?.bilder || []
  const gesichter = g.filter(x => (x.boxen || []).length && !x.verpixelt)
  if (gesichter.length) neu('mute', `Kundengalerie: auf ${n(gesichter.length, 'Bild sind', 'Bildern sind')} Gesichter erkannt und nicht verpixelt.`, '/content/website/galerie', 'prüfen')
  const ungeprueft = g.filter(x => !x.boxen)
  if (ungeprueft.length) neu('mute', `Kundengalerie: ${n(ungeprueft.length, 'Bild ist', 'Bilder sind')} noch nicht auf Gesichter geprüft. Das passiert beim nächsten Galerie-Lauf.`, '/content/website/galerie', 'ansehen')
  return liste
}

function aenderungen(d) {
  const l = []
  for (const s of d.seiten || []) if (s.modified) l.push({ zeit: s.modified, was: 'Seite', titel: s.label, ziel: `/content/website/seiten/${s.id}` })
  for (const b of d.beitraege?.beitraege || []) if (b.geaendert) l.push({ zeit: b.geaendert, was: 'Beitrag', titel: b.titel, wer: b.von, ziel: '/content/website/aktuelles' })
  if (d.hinweis?.updatedAt) l.push({ zeit: d.hinweis.updatedAt, was: 'Hinweisbalken', titel: d.hinweis.text || '(ohne Text)', wer: d.hinweis.updatedBy, ziel: '/content/website/hinweis' })
  if (d.galerie?.geaendert) l.push({ zeit: d.galerie.geaendert, was: 'Kundengalerie', titel: `${(d.galerie.bilder || []).length} Bilder online`, ziel: '/content/website/galerie' })
  return l.sort((a, b) => Date.parse(b.zeit) - Date.parse(a.zeit)).slice(0, 8)
}

export default function InhalteUebersicht() {
  const [d, setD] = useState(null)
  const [fehlt, setFehlt] = useState([])

  useEffect(() => {
    let da = true
    const keys = Object.keys(QUELLEN)
    Promise.allSettled(keys.map(k => fetch(QUELLEN[k]).then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))))
      .then(res => {
        if (!da) return
        setD(Object.fromEntries(keys.map((k, i) => [k, res[i].status === 'fulfilled' ? res[i].value : null])))
        setFehlt(keys.filter((_, i) => res[i].status !== 'fulfilled'))
      })
    return () => { da = false }
  }, [])

  if (!d) return <Laedt />

  const b = d.beitraege?.beitraege || []
  const online = b.filter(x => x.status === 'veroeffentlicht').length
  const entwuerfe = b.filter(x => x.status === 'entwurf').length
  const stand = d.hinweis ? hinweisStand(d.hinweis) : null
  const balken = !stand ? '–' : stand.ton === 'ok' ? 'An' : stand.ton === 'warn' ? 'Geplant' : stand.ton === 'err' ? 'Abgelaufen' : 'Aus'
  const galerie = d.galerie?.bilder || []
  const todo = aufgaben(d)
  const letzte = aenderungen(d)
  const seitenStand = (d.seiten || []).map(s => s.modified).filter(Boolean).sort().pop()

  return (
    <div style={{ maxWidth: 1400, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Seitenkopf titel="Inhalte" text="Website randl.group und Gasshop auf einen Blick: was online ist, was ansteht und was zuletzt geändert wurde.">
        <Link className="btn btn-secondary" to="/content/konverter">Bilder und Videos umwandeln</Link>
        <Link className="btn btn-primary" to="/content/website/aktuelles">Beitrag schreiben</Link>
      </Seitenkopf>

      {!!fehlt.length && <Meldung msg={{ ok: false, text: `Nicht geladen: ${fehlt.map(k => NAMEN[k]).join(', ')}. Die Zahlen dazu fehlen unten.` }} />}

      <Panel>
        <div className="ui-kz-leiste">
          <div className="ui-kz ui-kz--gross"><span>Beiträge online</span><b>{d.beitraege ? online : '–'}</b><span>{n(entwuerfe, 'Entwurf', 'Entwürfe')}, {b.length - online - entwuerfe} deaktiviert</span></div>
          <div className="ui-kz ui-kz--gross"><span>Hinweisbalken</span><b className={stand?.ton === 'err' ? 'is-warn' : undefined}>{balken}</b><span>{stand ? stand.text : 'nicht geladen'}</span></div>
          <div className="ui-kz ui-kz--gross"><span>Kundengalerie</span><b>{d.galerie ? galerie.length : '–'}</b><span>Bilder online, {(d.galerie?.ausgeblendet || []).length} im Papierkorb</span></div>
          <div className="ui-kz ui-kz--gross"><span>Seiten</span><b>{d.seiten ? d.seiten.length : '–'}</b><span>{seitenStand ? `zuletzt geändert ${zeitDe(seitenStand)}` : 'auf randl.group'}</span></div>
        </div>
      </Panel>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <Panel title="Zu erledigen" style={{ flex: '3 1 480px' }}>
          {!todo.length
            ? <p className="ui-hint" style={{ padding: 16, fontSize: 15 }}>Nichts offen. Balken, Beiträge und Bilder sind in Ordnung.</p>
            : todo.map((t, i) => (
              <div key={i} className="ui-todo">
                <span className={`ui-dot${t.ton === 'mute' ? '' : ` ui-dot--${t.ton}`}`} aria-hidden="true" />
                <span>{t.ton === 'err' && <b>Dringend: </b>}{t.text}</span>
                <Link className="ui-link" to={t.ziel}>{t.tun}</Link>
              </div>
            ))}
        </Panel>

        <Panel title="Bereiche" style={{ flex: '2 1 340px' }}>
          {[
            ['/content/website/seiten', 'Website randl.group', 'Seiten, Aktuelles, Hinweisbalken, Bilder, Kundengalerie'],
            ['/content/shop/texte', 'Gasshop', 'Texte, Kacheln und Produktbilder, Zusatz-CSS'],
            ['/content/konverter', 'Konverter', 'Bilder und Videos fürs Web kleiner machen'],
            ['/finance/kunden/mitteilungen', 'Mitteilungen an Shop-Kunden', 'stehen im Gashandel bei den Kunden'],
          ].map(([ziel, titel, text]) => (
            <Link key={ziel} to={ziel} className="ui-todo" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', textDecoration: 'none' }}>
              <span><b>{titel}</b><br /><span className="ui-table-sub">{text}</span></span>
              <span aria-hidden="true" style={{ color: 'var(--text2)' }}>→</span>
            </Link>
          ))}
        </Panel>
      </div>

      <Panel title="Zuletzt geändert">
        {!letzte.length ? <p className="ui-hint" style={{ padding: 16 }}>Noch keine Änderungen.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead><tr><th>Zeit</th><th>Was</th><th>Titel</th><th>Wer</th></tr></thead>
              <tbody>
                {letzte.map((l, i) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: 'nowrap' }}>{zeitDe(l.zeit)}</td>
                    <td>{l.was}</td>
                    <td><Link to={l.ziel} style={{ color: 'var(--text1)', fontWeight: 700, textDecoration: 'none' }}>{l.titel}</Link></td>
                    <td className="ui-table-sub">{l.wer || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
