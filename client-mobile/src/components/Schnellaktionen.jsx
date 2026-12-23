import { useEffect, useState } from 'react'
import { ShoppingCart, UserPlus, Plane, Clock, NotebookPen, ClipboardCheck, PackageMinus } from 'lucide-react'

// Die häufigsten Wege vom Startbildschirm aus, nur mit passender Berechtigung
const AKTIONEN = [
  { key: 'bestellung', label: 'Bestellung erfassen', area: 'gashandel', icon: ShoppingCart },
  { key: 'kunden', label: 'Neuer Kunde', area: 'gashandel', icon: UserPlus },
  { key: 'inventur', label: 'Inventur', area: 'lager.inventur', icon: ClipboardCheck, wawi: true }, // #682 PR 7
  { key: 'entnahme', label: 'Entnahme', area: 'lager.entnahme', icon: PackageMinus, wawi: true }, // #682 PR 6, nur wenn die Warenwirtschaft an ist
  { key: 'urlaub', label: 'Urlaub', area: 'urlaub.eigen', icon: Plane },
  { key: 'zeit', label: 'Zeiterfassung', area: 'zeit.eigen', icon: Clock },
  { key: 'notizen', label: 'Notizen', area: 'notizen', icon: NotebookPen },
]

export default function Schnellaktionen({ hasArea, onNavigate }) {
  // Warenwirtschaft an? Nur fragen, wenn die Person entnehmen darf; Fehler = Kachel ausblenden
  const [wawi, setWawi] = useState(false)
  const fragWawi = hasArea('lager.entnahme') || hasArea('lager.inventur')
  useEffect(() => {
    if (!fragWawi) return
    fetch('/api/wawi/status', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setWawi(!!(s && s.aktiv)))
      .catch(() => setWawi(false))
  }, [fragWawi])
  const sichtbar = AKTIONEN.filter((a) => hasArea(a.area) && (!a.wawi || wawi))
  if (sichtbar.length === 0) return null
  // Die Bestellung steht als großer Knopf voran, der Rest darunter in der gewohnten Reihenfolge
  const haupt = sichtbar.find((a) => a.key === 'bestellung')
  const rest = sichtbar.filter((a) => a !== haupt)
  return (
    <>
    {haupt && (
      <button type="button" className="btn-primary haupt-aktion" onClick={() => onNavigate(haupt.key)}>
        <haupt.icon size={22} />{haupt.label}
      </button>
    )}
    {rest.length > 0 && <div className="aktionen-grid">
      {rest.map(({ key, label, icon: Icon }) => (
        <button key={key} type="button" className="aktion-kachel" onClick={() => onNavigate(key)}>
          <Icon size={23} />
          <span>{label}</span>
        </button>
      ))}
    </div>}
    </>
  )
}
