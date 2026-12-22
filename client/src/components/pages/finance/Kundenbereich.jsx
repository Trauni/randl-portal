// Kunden mit zwei Reitern (#609): Kundenliste (/finance/kunden) und Info-Mail (/finance/kunden/info-mail).
// Die alte Adresse /finance/info-mail leitet um. Beide Reiter brauchen dasselbe Recht (gashandel).
import { useNavigate } from 'react-router-dom';
import { Panel, Tabs } from '../../ui';
import Customers from './Customers';
import InfoMail from './InfoMail';

const REITER = [
  { id: 'liste',     label: 'Kundenliste', pfad: '/finance/kunden' },
  { id: 'info-mail', label: 'Info-Mail',   pfad: '/finance/kunden/info-mail' },
];

export default function Kundenbereich({ tab = 'liste' }) {
  const navigate = useNavigate();
  const reiter = (
    <Panel>
      <Tabs items={REITER} value={tab} onChange={id => navigate(REITER.find(r => r.id === id).pfad)} label="Kunden" />
    </Panel>
  );
  return tab === 'info-mail' ? <InfoMail reiter={reiter} /> : <Customers reiter={reiter} />;
}
