import { useState } from 'react'
import {
  LayoutDashboard, ShoppingCart, UserPlus, QrCode, NotebookPen,
  Plane, Clock, User, LogOut, CalendarDays, Camera, Bell, CheckCheck, Moon,
} from 'lucide-react'
import { gespeichertesTheme, setzeTheme } from '../utils/theme.js'

const ITEMS = [
  { key: 'dashboard', label: 'Mini-Dashboard', area: 'dashboard', icon: LayoutDashboard },
  { key: 'mitteilungen', label: 'Mitteilungen', area: 'dashboard', icon: Bell },
  { key: 'freigaben', label: 'Urlaub freigeben', area: 'hr.urlaubskalender', icon: CheckCheck },
  { key: 'bestellung', label: 'Bestellung erfassen', area: 'gashandel', icon: ShoppingCart },
  { key: 'kunden', label: 'Neue Kunden anlegen', area: 'gashandel', icon: UserPlus },
  { key: 'kunden-qr', label: 'Kunden-QR-Code', area: 'gashandel', icon: QrCode },
  { key: 'lieferrhythmus', label: 'Lieferrhythmus', area: 'gashandel', icon: CalendarDays },
  { key: 'metall-fotos', label: 'Maschinenbau: Fotos', area: 'metallarbeiten.vorgaenge', icon: Camera },
  { key: 'notizen', label: 'Notizen', area: 'notizen', icon: NotebookPen },
  { key: 'urlaub', label: 'Mein Urlaub', area: 'urlaub.eigen', icon: Plane },
  { key: 'zeit', label: 'Zeiterfassung', area: 'zeit.eigen', icon: Clock },
  { key: 'profil', label: 'Profil', area: 'profil', icon: User },
]

export default function BurgerMenu({ user, hasArea, activeView, onNavigate, onClose }) {
  const [dunkel, setDunkel] = useState(() => gespeichertesTheme() === 'dunkel')
  return (
    <div className="menu-overlay" onClick={onClose}>
      <nav className="menu-panel" aria-label="Menü" onClick={(e) => e.stopPropagation()}>
        <div className="menu-user-row">
          <div className="avatar large">{user.avatarInitials || '?'}</div>
          <div>
            <div className="menu-user-name">{user.fullName || user.username}</div>
            <div className="menu-user-role">{user.role}</div>
          </div>
        </div>

        {ITEMS.filter((item) => hasArea(item.area)).map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.key}
              type="button"
              className={`menu-item${activeView === item.key ? ' active' : ''}`}
              onClick={() => onNavigate(item.key)}
            >
              <Icon size={22} />
              <span className="menu-item-label">{item.label}</span>
            </button>
          )
        })}

        <label className="menu-item menu-ansicht">
          <Moon size={22} />
          <span className="menu-item-label">Dunkle Ansicht</span>
          <input type="checkbox" role="switch" checked={dunkel}
            onChange={(e) => setDunkel(setzeTheme(e.target.checked ? 'dunkel' : 'hell') === 'dunkel')} />
        </label>

        <a className="menu-item menu-logout" href="/auth/logout">
          <LogOut size={20} />
          <span className="menu-item-label">Abmelden</span>
        </a>
      </nav>
    </div>
  )
}
