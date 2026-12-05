import { useState } from 'react';
import { Building2, Sparkles } from 'lucide-react';
import B2BClients from '../B2BClients';
import SectionTemplate from '../SectionTemplate';

export default function Mascotte() {
  const [tab, setTab] = useState('overview');
  return <div className="section-page mascotte-page">
    <div className="partyhouse-heading warehouse-heading"><div className="section-hero-icon"><Sparkles size={29} /></div><div><p className="eyebrow">PERSONAGGI E DISPONIBILITÀ</p><h1>Mascotte</h1><p>Costumi, prenotazioni e clienti B2B condivisi.</p></div></div>
    <nav className="section-tabs" aria-label="Sezioni mascotte"><button type="button" className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}><Sparkles size={16} /> Mascotte</button><button type="button" className={tab === 'clients' ? 'active' : ''} onClick={() => setTab('clients')}><Building2 size={16} /> Clienti B2B</button></nav>
    {tab === 'overview' && <SectionTemplate icon={Sparkles} title="Mascotte" label="PERSONAGGI E DISPONIBILITÀ" description="Gestisci mascotte, costumi e prenotazioni." color="#ffb56b" cards={['Mascotte', 'Costumi', 'Prenotazioni', 'Disponibilità']} />}
    {tab === 'clients' && <B2BClients />}
  </div>;
}
