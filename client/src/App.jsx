import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import Layout from './components/Layout/Layout'
import Dashboard from './components/pages/Dashboard'
import VacationRequest from './components/pages/VacationRequest'
import MetallVorgaenge from './components/pages/metall/Vorgaenge'
import MetallZuordnen from './components/pages/metall/Zuordnen'
import MetallEingang from './components/pages/metall/Eingang'
import MetallVorgangDetail from './components/pages/metall/VorgangDetail'
import Metallkunden from './components/pages/metall/Metallkunden'
import VacationCalendar from './components/pages/VacationCalendar'
import Profile from './components/pages/Profile'
import ITBereich from './components/pages/it/ITBereich'
import Orders   from './components/pages/finance/Orders';
import Kundenbereich from './components/pages/finance/Kundenbereich';
import DeliveryRhythm from './components/pages/finance/DeliveryRhythm';
import EinkaufspreiseWeiter from './components/pages/finance/EinkaufspreiseWeiter';
import ArtikelListe from './components/pages/finance/ArtikelListe';
import ArtikelDetail from './components/pages/finance/ArtikelDetail';
import Einstellungen, { AlteWawiEinstellungen } from './components/pages/einstellungen/Einstellungen';
import FahrerApp from './components/pages/FahrerApp';
import Belege from './components/pages/finance/Belege';
import Disposition from './components/pages/finance/Disposition';
import WawiBestaende from './components/pages/wawi/Bestaende';
import WawiBuchungen from './components/pages/wawi/Buchungen';
import WawiReservierungen from './components/pages/wawi/Reservierungen';
import WawiUebersicht from './components/pages/wawi/Uebersicht';
import WawiPflege from './components/pages/wawi/Pflege';
import WawiInventur from './components/pages/wawi/Inventur';
import WawiBestellvorschlag from './components/pages/wawi/Bestellvorschlag';
import { CmsEditorPage } from './components/pages/content/CmsEditor'
import { InhalteWebsite, InhalteShop, AlterSeitenLink } from './components/pages/content/InhalteZentrale'
import InhalteUebersicht from './components/pages/content/InhalteUebersicht'
import Konverter from './components/pages/content/Konverter'
import Mitarbeiter from './components/pages/hr/Mitarbeiter'
import Zeiterfassung from './components/pages/hr/Zeiterfassung'
import Zeltplaner from './components/pages/zeltverleih/Zeltplaner'
import Zeltprojekte from './components/pages/zeltverleih/Zeltprojekte'

function AuthGuard({ children }) {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-logo">ℛ</div>
        <p style={{ color: 'var(--text3)', fontSize: 13 }}>Wird geladen…</p>
      </div>
    )
  }
  if (!user) {
    // Nach dem Login zurück auf die aufgerufene Seite (z. B. /fahrer-app aus dem Update-Hinweis der App, #666)
    const ziel = window.location.pathname + window.location.search
    window.location.href = ziel && ziel !== '/' ? '/auth/login?redirect=' + encodeURIComponent(ziel) : '/auth/login'
    return null
  }
  return children
}

function AppRoutes() {
  const { hasArea } = useAuth()
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="urlaub" element={<VacationRequest />} />
        <Route path="metallarbeiten/vorgaenge" element={
          hasArea('metallarbeiten.vorgaenge') ? <MetallVorgaenge /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="metallarbeiten/vorgaenge/:id" element={
          hasArea('metallarbeiten.vorgaenge') ? <MetallVorgangDetail /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="metallarbeiten/kunden" element={
          hasArea('metallarbeiten.kunden') ? <Metallkunden /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="metallarbeiten/eingang" element={
          hasArea('metallarbeiten.vorgaenge') ? <MetallEingang /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="metallarbeiten/zuordnen" element={
          hasArea('metallarbeiten.vorgaenge') ? <MetallZuordnen /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="profil" element={<Profile />} />
        <Route path="fahrer-app" element={<FahrerApp />} />
        {/* HR-Sektion */}
        <Route path="hr/urlaubskalender" element={
          hasArea('hr.urlaubskalender') ? <VacationCalendar /> : <Navigate to="/dashboard" replace />
        } />
        {/* Legacy-Redirect */}
        <Route path="zeit" element={<Zeiterfassung eigen />} />
        <Route path="hr/zeiterfassung" element={
          hasArea('hr.zeitauswertung') ? <Zeiterfassung /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="hr/mitarbeiter" element={
          hasArea('hr.mitarbeiter') ? <Mitarbeiter /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="urlaub/kalender" element={<Navigate to="/hr/urlaubskalender" replace />} />
        {/* IT: vier Reiter auf einer Seite (#677); alte Adressen leitet ITBereich um */}
        <Route path="it" element={<Navigate to="/it/uebersicht" replace />} />
        <Route path="it/:tab" element={
          hasArea('it') ? <ITBereich /> : <Navigate to="/dashboard" replace />
        } />
        <Route path="finance/kunden" element={<Kundenbereich />} />
        <Route path="finance/kunden/info-mail" element={<Kundenbereich tab="info-mail" />} />
        <Route path="finance/rhythmus"  element={<DeliveryRhythm />} />
        <Route path="finance/kunden/mitteilungen" element={<Kundenbereich tab="mitteilungen" />} />
        <Route path="finance/mitteilungen" element={<Navigate to="/finance/kunden/mitteilungen" replace />} />
        <Route path="finance/info-mail" element={<Navigate to="/finance/kunden/info-mail" replace />} />
        {/* Alte Seiten Artikelstamm, Produkte und Einkaufspreise sind in „Artikel“ aufgegangen (#606) */}
        <Route path="gashandel/artikel" element={<Navigate to="/gashandel/artikel/liste" replace />} />
        <Route path="gashandel/artikel/liste" element={<ArtikelListe />} />
        <Route path="gashandel/artikel/:nr" element={<ArtikelDetail />} />
        {/* #682 Warenwirtschaft: Seiten prüfen den Schalter selbst (API antwortet 409, solange sie aus ist) */}
        <Route path="wawi" element={hasArea('artikel.lesen') ? <WawiUebersicht /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/inventur" element={hasArea('artikel.lesen') ? <WawiInventur /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/pflege" element={hasArea('artikel.lesen') ? <WawiPflege /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/bestand" element={hasArea('artikel.lesen') ? <WawiBestaende /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/buchungen" element={hasArea('artikel.lesen') ? <WawiBuchungen /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/bestellvorschlag" element={hasArea('artikel.lesen') ? <WawiBestellvorschlag /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/reservierungen" element={hasArea('artikel.lesen') ? <WawiReservierungen /> : <Navigate to="/dashboard" replace />} />
        <Route path="wawi/einstellungen" element={<AlteWawiEinstellungen />} />
        <Route path="gashandel/einkaufspreise" element={<EinkaufspreiseWeiter />} />
        <Route path="einstellungen" element={<Einstellungen />} />
        <Route path="einstellungen/:punkt" element={<Einstellungen />} />
        <Route path="gashandel/einstellungen" element={<Navigate to="/einstellungen" replace />} />
        <Route path="gashandel/belege" element={<Belege />} />
        <Route path="gashandel/ladebasen" element={<Navigate to="/einstellungen/ladebasen" replace />} />
        <Route path="gashandel/disposition" element={<Disposition />} />
        <Route path="gashandel/tourplanung" element={<Navigate to="/gashandel/disposition" replace />} />
        <Route path="finance/bestellungen" element={<Orders />} />
        <Route path="finance/produkte"     element={<Navigate to="/gashandel/artikel/liste" replace />} />
        {/* Inhalte-Zentrale (#676): Übersicht, Website, Gasshop, Konverter. Alte Adressen leiten um. */}
        <Route path="content" element={<Navigate to="/content/uebersicht" replace />} />
        <Route path="content/uebersicht" element={<InhalteUebersicht />} />
        <Route path="content/website" element={<Navigate to="/content/website/seiten" replace />} />
        <Route path="content/website/seiten/:id" element={<CmsEditorPage />} />
        <Route path="content/website/:tab" element={<InhalteWebsite />} />
        <Route path="content/shop" element={<Navigate to="/content/shop/texte" replace />} />
        <Route path="content/shop/:tab" element={<InhalteShop />} />
        <Route path="content/konverter" element={<Konverter />} />
        <Route path="content/cms" element={<Navigate to="/content/website/seiten" replace />} />
        <Route path="content/cms/edit/:id" element={<AlterSeitenLink />} />
        <Route path="content/bilder" element={<Navigate to="/content/website/bilder" replace />} />
        <Route path="content/hinweis" element={<Navigate to="/content/website/hinweis" replace />} />
        <Route path="content/aktuelles" element={<Navigate to="/content/website/aktuelles" replace />} />
        <Route path="zeltverleih/zeltplaner" element={<Zeltplaner />} />
        <Route path="zeltverleih/projekte" element={<Zeltprojekte />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AuthGuard>
        <AppRoutes />
      </AuthGuard>
    </AuthProvider>
  )
}
