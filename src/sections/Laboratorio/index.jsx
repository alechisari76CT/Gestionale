import { useState } from 'react';
import { Building2, FileText, FlaskConical, Settings2, Shapes, ShoppingBag } from 'lucide-react';
import Machines from './Machines';
import ConfigurableProductsPreview from '../ConfigurableProducts/ConfigurableProductsPreview';
import Quotes from '../Quotes';
import Orders from '../Orders';
import B2BClients from '../B2BClients';

export default function Laboratorio() {
  const [tab, setTab] = useState('machines');
  return <div className="laboratory-page section-page">
    <div className="partyhouse-heading warehouse-heading">
      <div className="section-hero-icon"><FlaskConical size={30} /></div>
      <div><p className="eyebrow">PRODUZIONE E COMMERCIALE</p><h1>Laboratorio</h1><p>Macchinari, catalogo prodotti, preventivi e ordini catalogo.</p></div>
    </div>
    <nav className="section-tabs laboratory-tabs" aria-label="Sezioni laboratorio">
      <button type="button" className={tab === 'machines' ? 'active' : ''} onClick={() => setTab('machines')}><Settings2 size={17} /> Macchinari</button>
      <button type="button" className={tab === 'catalog' ? 'active' : ''} onClick={() => setTab('catalog')}><Shapes size={17} /> Catalogo Prodotti</button>
      <button type="button" className={tab === 'quotes' ? 'active' : ''} onClick={() => setTab('quotes')}><FileText size={17} /> Preventivi</button>
      <button type="button" className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}><ShoppingBag size={17} /> Ordini Catalogo</button>
      <button type="button" className={tab === 'clients' ? 'active' : ''} onClick={() => setTab('clients')}><Building2 size={17} /> Clienti B2B</button>
    </nav>
    {tab === 'machines' && <Machines />}
    {tab === 'catalog' && <ConfigurableProductsPreview />}
    {tab === 'quotes' && <Quotes />}
    {tab === 'orders' && <Orders />}
    {tab === 'clients' && <B2BClients />}
  </div>;
}
