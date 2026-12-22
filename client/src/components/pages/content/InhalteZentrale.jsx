// Inhalte-Zentrale (#676): zwei Sammelseiten mit Reitern, nach Ziel sortiert.
//   /content/website/:tab  → randl.group (Seiten, Aktuelles, Hinweisbalken, Bilder, Kundengalerie)
//   /content/shop/:tab     → Gasshop (Texte, Bilder, Zusatz-CSS)
// Der Reiter steht in der Adresse, damit Links und „Zurück“ funktionieren. Alte Adressen leiten in App.jsx um.
import { Navigate, useNavigate, useParams, Link } from 'react-router-dom'
import { Panel, Tabs } from '../../ui'
import { Seitenkopf } from './bausteine'
import { CmsPage } from './CmsEditor'
import Aktuelles from './Aktuelles'
import Hinweisbalken from './Hinweisbalken'
import WebsiteBilder from './WebsiteBilder'
import GalerieVerwaltung from './GalerieVerwaltung'
import ShopTexte from './ShopTexte'
import ShopBilder from './ShopBilder'
import ShopCss from './ShopCss'

export const WEBSITE_TABS = [
  { id: 'seiten',    label: 'Seiten',        Seite: CmsPage },
  { id: 'aktuelles', label: 'Aktuelles',     Seite: Aktuelles },
  { id: 'hinweis',   label: 'Hinweisbalken', Seite: Hinweisbalken },
  { id: 'bilder',    label: 'Bilder',        Seite: WebsiteBilder },
  { id: 'galerie',   label: 'Kundengalerie', Seite: GalerieVerwaltung },
]
export const SHOP_TABS = [
  { id: 'texte',  label: 'Texte',     Seite: ShopTexte },
  { id: 'bilder', label: 'Bilder',    Seite: ShopBilder },
  { id: 'css',    label: 'Zusatz-CSS', Seite: ShopCss },
]

function Sammelseite({ basis, tabs, titel, text, children }) {
  const { tab } = useParams()
  const navigate = useNavigate()
  const aktiv = tabs.find(t => t.id === tab)
  if (!aktiv) return <Navigate to={`${basis}/${tabs[0].id}`} replace />
  const { Seite } = aktiv
  return (
    <div style={{ maxWidth: 1400, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Seitenkopf titel={titel} text={text}>{children}</Seitenkopf>
      <Panel>
        <Tabs items={tabs} value={aktiv.id} onChange={id => navigate(`${basis}/${id}`)} label={titel} />
        <div style={{ padding: 18 }}><Seite key={aktiv.id} /></div>
      </Panel>
    </div>
  )
}

export function InhalteWebsite() {
  return (
    <Sammelseite basis="/content/website" tabs={WEBSITE_TABS} titel="Website randl.group"
      text="Alles, was auf randl.group steht: Seitentexte, Beiträge, der Hinweisbalken und die Bilder.">
      <a className="btn btn-secondary" href="https://randl.group" target="_blank" rel="noreferrer">randl.group öffnen ↗</a>
    </Sammelseite>
  )
}

export function InhalteShop() {
  return (
    <Sammelseite basis="/content/shop" tabs={SHOP_TABS} titel="Gasshop"
      text="Texte, Bilder und Aussehen von shop.randl.group. Änderungen wirken sofort.">
      <Link className="btn btn-secondary" to="/finance/kunden/mitteilungen">Mitteilungen an Shop-Kunden →</Link>
      <a className="btn btn-secondary" href="https://shop.randl.group" target="_blank" rel="noreferrer">Shop öffnen ↗</a>
    </Sammelseite>
  )
}

// Alte Adresse /content/cms/edit/:id
export function AlterSeitenLink() {
  const { id } = useParams()
  return <Navigate to={`/content/website/seiten/${id}`} replace />
}
