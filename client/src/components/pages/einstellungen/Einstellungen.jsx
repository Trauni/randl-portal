// Zentrale Einstellungen: Übersicht (/einstellungen) und je Punkt eine Adresse (/einstellungen/:punkt), oben die Bereiche, darunter ihre Reiter.
// Ersetzt die getrennten Seiten unter Gashandel (Disposition, Fahrer-App) und Warenwirtschaft; die alten Adressen leiten um.
// Welche Punkte es gibt und welches Recht sie brauchen, steht in utils/einstellungen.js.
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { sichtbareEinstellungen, zielAusWawiTab } from '../../../utils/einstellungen';
import { Panel, Tabs } from '../../ui';
import { Seitenkopf, Chips } from '../content/bausteine';
import LadebasenTab from './LadebasenTab';
import TourvorlagenTab from './TourvorlagenTab';
import BestellungenTab from './BestellungenTab';
import GeraeteTab from './GeraeteTab';
import AppVersionTab from './AppVersionTab';
import LagerverkaufTab from './LagerverkaufTab';
import WawiEinstellung from '../wawi/WawiEinstellungen';

const SEITEN = {
  ladebasen: LadebasenTab,
  tourvorlagen: TourvorlagenTab,
  stichtag: BestellungenTab,
  geraete: GeraeteTab,
  'app-version': AppVersionTab,
  lagerverkauf: LagerverkaufTab,
  schalter: () => <WawiEinstellung punkt="schalter" />,
  lagerorte: () => <WawiEinstellung punkt="lagerorte" />,
  schwellen: () => <WawiEinstellung punkt="schwellen" />,
  lieferanten: () => <WawiEinstellung punkt="lieferanten" />,
  abgleich: () => <WawiEinstellung punkt="abgleich" />,
};

function Uebersicht({ bereiche }) {
  return (
    <div style={{ maxWidth: 1400, display: 'grid', gap: 16 }}>
      <Seitenkopf titel="Einstellungen" text="Alles, was das Portal, die Fahrer-App und das Lager steuert, an einer Stelle." />
      <div className="ui-einst-karten">
        {bereiche.map((b) => (
          <Panel key={b.id} title={b.label}>
            {b.punkte.map((p) => (
              <Link key={p.id} to={`/einstellungen/${p.id}`} className="ui-todo ui-einst-zeile">
                <span><b>{p.label}</b><br /><span className="ui-table-sub">{p.text}</span></span>
                <span aria-hidden="true" style={{ color: 'var(--text2)' }}>→</span>
              </Link>
            ))}
          </Panel>
        ))}
      </div>
    </div>
  );
}

export default function Einstellungen() {
  const { punkt } = useParams();
  const { hasArea } = useAuth();
  const navigate = useNavigate();
  const bereiche = sichtbareEinstellungen(hasArea);
  if (!bereiche.length) return <Navigate to="/dashboard" replace />;
  if (!punkt) return <Uebersicht bereiche={bereiche} />;

  const bereich = bereiche.find((b) => b.punkte.some((p) => p.id === punkt));
  if (!bereich) return <Navigate to="/einstellungen" replace />;
  const Seite = SEITEN[punkt];

  const gehZu = (id) => navigate(`/einstellungen/${id}`);

  return (
    <div style={{ maxWidth: 1400, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <Seitenkopf titel="Einstellungen" text={<Link className="ui-link" to="/einstellungen">← Alle Einstellungen</Link>} />
      {bereiche.length > 1 && (
        <Chips label="Bereich" items={bereiche} value={bereich.id} onChange={(id) => gehZu(bereiche.find((b) => b.id === id).punkte[0].id)} />
      )}
      <Panel>
        <Tabs items={bereich.punkte} value={punkt} onChange={gehZu} label={bereich.label} />
        <div style={{ padding: 18 }}><Seite key={punkt} /></div>
      </Panel>
    </div>
  );
}

/** Alte Adresse /wawi/einstellungen?tab=… */
export function AlteWawiEinstellungen() {
  const [params] = useSearchParams();
  return <Navigate to={zielAusWawiTab(params.get('tab'))} replace />;
}
