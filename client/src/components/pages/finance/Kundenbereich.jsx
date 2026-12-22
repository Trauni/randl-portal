// Kunden mit drei Reitern (#609): Kundenliste (/finance/kunden), Mitteilungen im Shop (/finance/kunden/mitteilungen)
// und Info-Mail (/finance/kunden/info-mail). Die alten Adressen /finance/mitteilungen und /finance/info-mail leiten um.
// Alle Reiter brauchen dasselbe Recht (gashandel).
import { useNavigate } from 'react-router-dom';
import { Panel, Tabs } from '../../ui';
import Customers from './Customers';
import InfoMail from './InfoMail';
import ShopNews from './ShopNews';

const REITER = [
  { id: 'liste',     label: 'Kundenliste', pfad: '/finance/kunden' },
  { id: 'mitteilungen', label: 'Mitteilungen', pfad: '/finance/kunden/mitteilungen' },
  { id: 'info-mail', label: 'Info-Mail',   pfad: '/finance/kunden/info-mail' },
];

export default function Kundenbereich({ tab = 'liste' }) {
  const navigate = useNavigate();
  const reiter = (
    <Panel>
      <Tabs items={REITER} value={tab} onChange={id => navigate(REITER.find(r => r.id === id).pfad)} label="Kunden" />
    </Panel>
  );
  if (tab === 'mitteilungen') return <ShopNews reiter={reiter} />;
  return tab === 'info-mail' ? <InfoMail reiter={reiter} /> : <Customers reiter={reiter} />;
}
