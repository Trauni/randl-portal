// IT-Bereich (#677): vier Reiter auf einer Seite. Der Reiter steht in der Adresse (/it/uebersicht, /it/docker …).
// Alte Adressen (/it/system, /it/cleanup, /it/maintenance, /it/spam, /it/logs) leiten auf den passenden Reiter um.
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Panel, Tabs } from '../../ui';
import { Seitenkopf } from '../content/bausteine';
import ITUebersicht from './ITUebersicht';
import Docker from './Docker';
import Wartung from './Wartung';
import CloudflareDNS from './CloudflareDNS';

export const IT_TABS = [
  { id: 'uebersicht', label: 'Übersicht',  Seite: ITUebersicht },
  { id: 'docker',     label: 'Docker',     Seite: Docker },
  { id: 'wartung',    label: 'Wartung',    Seite: Wartung },
  { id: 'cloudflare', label: 'Cloudflare', Seite: CloudflareDNS },
];
const ALT = { system: 'uebersicht', spam: 'uebersicht', logs: 'uebersicht', cleanup: 'wartung', maintenance: 'wartung' };

export default function ITBereich() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const aktiv = IT_TABS.find(t => t.id === tab);
  if (!aktiv) return <Navigate to={`/it/${ALT[tab] || 'uebersicht'}`} replace />;
  const { Seite } = aktiv;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Seitenkopf titel="IT" text="Server, Dienste und Wartung auf einen Blick." />
      <Panel>
        <Tabs items={IT_TABS} value={aktiv.id} onChange={id => navigate(`/it/${id}`)} label="IT-Bereiche" />
      </Panel>
      <Seite key={aktiv.id} />
    </div>
  );
}
