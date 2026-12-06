import { useEffect, useState } from 'react';
import {
  Building2,
  ChefHat,
  Edit3,
  Handshake,
  PartyPopper,
  Shapes,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { readEventBookings } from '../../eventConfig';

const SUPPLIERS_KEY = 'external-service-suppliers';
const SERVICES_KEY = 'external-services';
const units = ['Una tantum', 'pz', 'Lt', 'kg'];
const supplierCategories = [
  { id: 'animation', label: 'Animazione' },
  { id: 'catering', label: 'Catering' },
  { id: 'other', label: 'Altro' },
];

function read(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function inferSupplierCategory(supplier, services = []) {
  const rawCategory = String(supplier?.category || '').trim().toLowerCase();
  if (['animation', 'catering', 'other'].includes(rawCategory)) return rawCategory;
  if (rawCategory === 'animazione') return 'animation';
  const linkedService = services.find((service) => service.supplierId === supplier?.id);
  if (linkedService?.category && ['animation', 'catering', 'other'].includes(linkedService.category)) return linkedService.category;
  const company = String(supplier?.company || '').toLocaleLowerCase('it');
  if (company.includes('animaz')) return 'animation';
  if (company.includes('cater')) return 'catering';
  return 'other';
}

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(value || 0);
const localDate = () => new Date().toISOString().slice(0, 10);

function readClosedEvents() {
  return readEventBookings().filter((event) => event.settlement?.registered);
}

function Modal({ title, eyebrow, onClose, children }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="client-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button></div>
        {children}
      </section>
    </div>
  );
}

const emptySupplier = { company: '', category: 'animation', phone: '', email: '', address: '', notes: '' };

function Suppliers({ suppliers, setSuppliers, services, monthlyCosts, monthCount, createRequest }) {
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptySupplier);
  const [search, setSearch] = useState('');
  const [showSupplierList, setShowSupplierList] = useState(() => localStorage.getItem('external-show-supplier-list') === 'true');
  const visible = suppliers.filter((supplier) => Object.values(supplier).some((value) => String(value).toLowerCase().includes(search.toLowerCase())));

  const open = (supplier = null) => {
    setEditing(supplier);
    setForm(supplier ?? emptySupplier);
    setModal(true);
  };

  useEffect(() => {
    if (createRequest > 0) open();
  }, [createRequest]);

  const save = (event) => {
    event.preventDefault();
    setSuppliers((items) => editing
      ? items.map((item) => item.id === editing.id ? { ...form, category: inferSupplierCategory(form), id: item.id } : item)
      : [...items, { ...form, category: inferSupplierCategory(form), id: randomUUID() }]);
    setModal(false);
  };

  const remove = (supplier) => {
    if (services.some((service) => service.supplierId === supplier.id)) {
      window.alert(`Non puoi eliminare ${supplier.company}: è collegato a uno o più servizi.`);
      return;
    }
    if (window.confirm(`Eliminare ${supplier.company}?`)) setSuppliers((items) => items.filter((item) => item.id !== supplier.id));
  };

  return (
    <section className="clients-folder">
      <div className="folder-toolbar"><div className="folder-title"><span className="external-supplier-icon"><Handshake size={21} /></span><div><h2>Fornitori servizi</h2><p>{suppliers.length} anagrafiche registrate</p></div></div></div>
      <div className="supplier-costs-section"><div className="supplier-monthly-costs"><div><strong>Costi mensili per fornitore</strong><span>{monthCount}</span></div><div className="supplier-monthly-table-wrap"><table className="supplier-monthly-table"><thead><tr><th>Fornitore</th>{monthlyCosts.columns.map((column) => <th key={column.key}>{column.label}</th>)}<th>Totale periodo</th></tr></thead><tbody>{suppliers.map((supplier) => <tr key={supplier.id}><td>{supplier.company}</td>{monthlyCosts.columns.map((column) => <td key={column.key}>{money(monthlyCosts.values[supplier.id]?.[column.key] || 0)}</td>)}<td className="supplier-total-cell"><strong>{money(monthlyCosts.columns.reduce((sum, column) => sum + Number(monthlyCosts.values[supplier.id]?.[column.key] || 0), 0))}</strong></td></tr>)}</tbody></table></div></div></div>
      <div className="supplier-list-toggle"><span>Elenco fornitori</span><button type="button" className={showSupplierList ? 'active' : ''} onClick={() => { setShowSupplierList(true); localStorage.setItem('external-show-supplier-list', 'true'); }}>Mostra</button><button type="button" className={!showSupplierList ? 'active' : ''} onClick={() => { setShowSupplierList(false); localStorage.setItem('external-show-supplier-list', 'false'); }}>Nascondi</button></div>
      <div className="table-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca ragione sociale o recapiti..." /></div></div>
      {showSupplierList && <div className="external-supplier-list">
        {visible.map((supplier) => (
          <article key={supplier.id}>
            <span><Building2 size={19} /></span>
            <div><strong>{supplier.company}</strong><small>{supplier.address || 'Indirizzo non inserito'}</small><span className={`supplier-type-badge ${inferSupplierCategory(supplier, services)}`}>{supplierCategories.find((category) => category.id === inferSupplierCategory(supplier, services))?.label || 'Altro'}</span></div>
            <div><strong>{supplier.phone || '—'}</strong><small>{supplier.email || '—'}</small></div>
            <div className="row-actions"><button onClick={() => open(supplier)} aria-label={`Modifica ${supplier.company}`}><Edit3 size={15} /></button><button className="danger" onClick={() => remove(supplier)} aria-label={`Elimina ${supplier.company}`}><Trash2 size={15} /></button></div>
          </article>
        ))}
      </div>}
      {showSupplierList && !visible.length && <div className="clients-empty"><div className="external-supplier-icon"><Handshake size={26} /></div><strong>{suppliers.length ? 'Nessun fornitore trovato' : 'Nessun fornitore di servizi'}</strong><p>Inserisci la ragione sociale e i recapiti del fornitore esterno.</p></div>}
      {modal && (
        <Modal title={editing ? 'Modifica fornitore servizi' : 'Nuovo fornitore servizi'} eyebrow="ANAGRAFICA SERVIZI ESTERNI" onClose={() => setModal(false)}>
          <form onSubmit={save}>
            <div className="form-grid">
              <label className="full-width">Ragione sociale *<input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} required autoFocus /></label>
              <label className="full-width">Categoria *<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} required>{supplierCategories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}</select></label>
              <label className="full-width">Indirizzo<input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
              <label>Telefono<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
              <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
              <label className="full-width">Note<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows="3" /></label>
            </div>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setModal(false)}>Annulla</button><button className="primary-button" type="submit">Salva fornitore</button></div>
          </form>
        </Modal>
      )}
    </section>
  );
}

const emptyService = { supplierId: '', service: '', categoryName: '', subcategory: '', unit: 'Una tantum', unitPrice: '', salePrice: '', notes: '', customizable: false, composable: false, components: [] };

function ServiceList({ category, suppliers, services, setServices, periodCost }) {
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyService);
  const [search, setSearch] = useState('');
  const isAnimation = category === 'animation';
  const isCatering = category === 'catering';
  const categoryLabel = isAnimation ? 'Animazione' : isCatering ? 'Catering' : 'Altro';
  const categorySuppliers = suppliers.filter((supplier) => inferSupplierCategory(supplier, services) === category);
  const CategoryIcon = isAnimation ? PartyPopper : isCatering ? ChefHat : Shapes;
  const categoryServices = services.filter((service) => service.category === category);
  const existingCategories = [...new Set(services.filter((service) => service.category === category).map((service) => service.categoryName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const visible = categoryServices.filter((service) => {
    const supplier = suppliers.find((item) => item.id === service.supplierId);
    return `${service.service} ${service.categoryName} ${service.subcategory} ${supplier?.company}`.toLowerCase().includes(search.toLowerCase());
  });

  const open = (service = null) => {
    setEditing(service);
    setForm(service ? { ...emptyService, ...service, components: service.components || [] } : emptyService);
    setModal(true);
  };

  const save = (event) => {
    event.preventDefault();
    const selectedSupplier = categorySuppliers.find((supplier) => supplier.id === form.supplierId);
    if (!selectedSupplier) {
      window.alert(`Seleziona un fornitore appartenente alla categoria ${categoryLabel}.`);
      return;
    }
    const normalized = {
      ...form,
      category,
      unitPrice: Number(form.unitPrice),
      salePrice: Number(form.salePrice),
      components: form.composable ? form.components.map((component) => ({
        ...component,
        quantity: Number(component.quantity),
        unitPrice: Number(component.unitPrice),
      })) : [],
    };
    setServices((items) => editing
      ? items.map((item) => item.id === editing.id ? { ...normalized, id: item.id } : item)
      : [...items, { ...normalized, id: randomUUID() }]);
    setModal(false);
  };

  return (
    <section className="clients-folder external-service-folder">
      <div className="folder-toolbar"><div className="folder-title"><span className={`${category}-icon`}><CategoryIcon size={21} /></span><div><h2>Listino {categoryLabel} <span className="service-period-total">{money(periodCost)}</span></h2><p>{categoryServices.length} servizi acquistabili · costo periodo selezionato</p></div></div><button className="primary-button" onClick={() => open()} disabled={!categorySuppliers.length}><Plus size={17} /> Nuovo servizio</button></div>
      <div className="table-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca servizio o fornitore..." /></div></div>
      <div className="clients-table-wrap">
        <table className="clients-table external-services-table"><thead><tr>{(isCatering || isAnimation) && <th>Categoria</th>}{(isCatering || isAnimation) && <th>Descrizione</th>}{!isCatering && !isAnimation && <th>Servizio</th>}<th>Fornitore</th><th>Unità di misura</th><th>Costo unitario</th><th>Prezzo vendita</th><th>Note</th><th><span className="sr-only">Azioni</span></th></tr></thead><tbody>
          {visible.map((service) => {
            const supplier = suppliers.find((item) => item.id === service.supplierId);
            return <tr key={service.id}>{(isCatering || isAnimation) && <td><strong>{service.categoryName}</strong>{service.customizable && <span className="customizable-badge">Personalizzabile</span>}</td>}{(isCatering || isAnimation) && <td>{service.subcategory || <span className="muted">—</span>}</td>}{!isCatering && !isAnimation && <td><strong>{service.service}</strong></td>}<td>{supplier?.company || 'Fornitore non disponibile'}</td><td><span className="unit-badge">{service.unit}</span></td><td className="service-cost">{money(service.unitPrice)}</td><td className="listino-price">{money(service.salePrice)}</td><td>{service.notes || <span className="muted">—</span>}</td><td><div className="row-actions"><button onClick={() => open(service)} aria-label={`Modifica ${service.service}`}><Edit3 size={15} /></button><button className="danger" onClick={() => { if (window.confirm(`Eliminare ${service.service}?`)) setServices((items) => items.filter((item) => item.id !== service.id)); }} aria-label={`Elimina ${service.service}`}><Trash2 size={15} /></button></div></td></tr>;
          })}
        </tbody></table>
      </div>
      {!visible.length && <div className="clients-empty"><div className={`${category}-icon`}><CategoryIcon size={26} /></div><strong>{categoryServices.length ? 'Nessun servizio trovato' : `Nessun servizio ${categoryLabel.toLowerCase()}`}</strong><p>{categorySuppliers.length ? 'Aggiungi il servizio al listino esterno con fornitore, unità, costo e prezzo di vendita.' : `Crea prima un fornitore con categoria ${categoryLabel}.`}</p></div>}
      {modal && (
        <Modal title={editing ? 'Modifica servizio' : `Nuovo servizio ${categoryLabel}`} eyebrow="LISTINO SERVIZI ESTERNI" onClose={() => setModal(false)}>
          <form onSubmit={save}>
            <div className="form-grid">
              <label className="full-width">Fornitore {categoryLabel} *<select value={form.supplierId} onChange={(event) => setForm({ ...form, supplierId: event.target.value })} required><option value="">Seleziona fornitore</option>{categorySuppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.company}</option>)}</select></label>
              {(isCatering || isAnimation) ? <>
                <label>Categoria *<input list={`external-categories-${category}`} value={form.categoryName} onChange={(event) => setForm({ ...form, categoryName: event.target.value, service: event.target.value })} placeholder={isCatering ? 'Es. Tavola calda' : 'Es. Spettacoli'} required autoFocus /><datalist id={`external-categories-${category}`}>{existingCategories.map((categoryName) => <option key={categoryName} value={categoryName} />)}</datalist></label>
                <label>Descrizione *<input value={form.subcategory} onChange={(event) => setForm({ ...form, subcategory: event.target.value, service: `${form.categoryName} · ${event.target.value}` })} placeholder={isCatering ? 'Es. Pizzette' : 'Es. Spettacolo bolle'} required /></label>
              </> : <label className="full-width">Servizio offerto *<input value={form.service} onChange={(event) => setForm({ ...form, service: event.target.value })} placeholder={isAnimation ? 'Es. Animatore 3 ore' : 'Es. Servizio extra'} required autoFocus /></label>}
              <label>Unità di misura *<select value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })}>{units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select></label>
              <label>Costo unitario (€) *<input type="number" min="0" step="0.01" value={form.unitPrice} onChange={(event) => setForm({ ...form, unitPrice: event.target.value })} required /></label>
              <label>Prezzo di vendita (€) *<input type="number" min="0" step="0.01" value={form.salePrice} onChange={(event) => setForm({ ...form, salePrice: event.target.value })} required /></label>
              <label className="full-width">Note<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows="3" /></label>
              <label className="form-checkbox full-width">
                <input type="checkbox" checked={Boolean(form.customizable)} onChange={(event) => setForm({ ...form, customizable: event.target.checked })} />
                <span><strong>Personalizzabile</strong><small>Mostra il campo personalizzazione nelle schede pacchetto ed evento.</small></span>
              </label>
              <label className="form-checkbox full-width">
                <input type="checkbox" checked={Boolean(form.composable)} onChange={(event) => setForm({ ...form, composable: event.target.checked, components: event.target.checked ? form.components : [] })} />
                <span><strong>Componibile</strong><small>Il servizio è composto da più voci con quantità e prezzo.</small></span>
              </label>
              {form.composable && <div className="composed-service-editor full-width">
                <div className="composed-service-heading"><strong>Componenti del servizio</strong><button type="button" className="secondary-button" onClick={() => setForm({ ...form, components: [...form.components, { id: randomUUID(), description: '', quantity: 1, unit: 'pz', unitPrice: '' }] })}><Plus size={14} /> Aggiungi voce</button></div>
                {form.components.map((component) => <div className="composed-service-row" key={component.id}>
                  <label>Descrizione<input value={component.description} onChange={(event) => setForm({ ...form, components: form.components.map((item) => item.id === component.id ? { ...item, description: event.target.value } : item) })} required /></label>
                  <label>Quantità<input type="number" min="0.001" step="0.001" value={component.quantity} onChange={(event) => setForm({ ...form, components: form.components.map((item) => item.id === component.id ? { ...item, quantity: event.target.value } : item) })} required /></label>
                  <label>Unità<select value={component.unit} onChange={(event) => setForm({ ...form, components: form.components.map((item) => item.id === component.id ? { ...item, unit: event.target.value } : item) })}>{units.map((unit) => <option key={unit}>{unit}</option>)}</select></label>
                  <label>Prezzo unitario<input type="number" min="0" step="0.01" value={component.unitPrice} onChange={(event) => setForm({ ...form, components: form.components.map((item) => item.id === component.id ? { ...item, unitPrice: event.target.value } : item) })} required /></label>
                  <button type="button" onClick={() => setForm({ ...form, components: form.components.filter((item) => item.id !== component.id) })} aria-label={`Rimuovi ${component.description || 'voce'}`}><Trash2 size={14} /></button>
                </div>)}
                {!form.components.length && <p>Aggiungi almeno una voce che compone il servizio.</p>}
              </div>}
            </div>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setModal(false)}>Annulla</button><button className="primary-button" type="submit">Salva servizio</button></div>
          </form>
        </Modal>
      )}
    </section>
  );
}

const tabs = [
  { id: 'suppliers', label: 'Fornitori Servizi', icon: Handshake },
  { id: 'animation', label: 'Animazione', icon: PartyPopper },
  { id: 'catering', label: 'Catering', icon: ChefHat },
  { id: 'other', label: 'Altro', icon: Shapes },
];

function ExternalServices() {
  const [active, setActive] = useState('suppliers');
  const [monthCount, setMonthCount] = useState('12');
  const [createSupplierRequest, setCreateSupplierRequest] = useState(0);
  const [services, setServices] = useState(() => read(SERVICES_KEY));
  const [suppliers, setSuppliers] = useState(() => read(SUPPLIERS_KEY).map((supplier) => ({
    ...supplier,
    category: inferSupplierCategory(supplier, read(SERVICES_KEY)),
  })));

  useEffect(() => localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(suppliers)), [suppliers]);
  useEffect(() => localStorage.setItem(SERVICES_KEY, JSON.stringify(services)), [services]);
  const allClosed = readClosedEvents();
  const selectedEnd = new Date(`${localDate()}T12:00:00`);
  const rangeStart = new Date(selectedEnd.getFullYear(), selectedEnd.getMonth() - Number(monthCount) + 1, 1);
  const rangeStartKey = `${rangeStart.getFullYear()}-${String(rangeStart.getMonth() + 1).padStart(2, '0')}-01`;
  const rangeEndKey = localDate();
  const closedEvents = allClosed.filter((event) => event.date >= rangeStartKey && event.date <= rangeEndKey);
  const serviceById = (id) => services.find((service) => service.id === id)
    || services.find((service) => id?.startsWith(`${service.id}-`));
  const supplierCosts = {};
  const categoryCosts = { animation: 0, catering: 0, other: 0 };
  closedEvents.forEach((event) => (event.loadedServiceLines || []).forEach((line) => {
    const service = serviceById(line.serviceId) || serviceById(line.key);
    if (!service) return;
    const amount = Number(line.cost || 0);
    supplierCosts[service.supplierId] = (supplierCosts[service.supplierId] || 0) + amount;
    categoryCosts[service.category] += amount;
  }));
  const requestedMonths = Number(monthCount);
  const columns = Array.from({ length: requestedMonths }, (_, index) => {
    const date = new Date(selectedEnd.getFullYear(), selectedEnd.getMonth() - requestedMonths + 1 + index, 1);
    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
      label: date.toLocaleDateString('it-IT', { month: 'short', year: '2-digit' }),
    };
  });
  const monthlyCosts = { columns, values: {} };
  allClosed.forEach((event) => {
    const key = event.date.slice(0, 7);
    if (!columns.some((column) => column.key === key)) return;
    (event.loadedServiceLines || []).forEach((line) => {
      const service = serviceById(line.serviceId) || serviceById(line.key);
      if (!service) return;
      monthlyCosts.values[service.supplierId] ??= {};
      monthlyCosts.values[service.supplierId][key] = Number(monthlyCosts.values[service.supplierId][key] || 0) + Number(line.cost || 0);
    });
  });

  return (
    <div className="external-services-page section-page">
      <div className="partyhouse-heading external-services-heading">
        <div className="section-hero-icon"><Handshake size={30} /></div>
        <div className="external-heading-title"><p className="eyebrow">FORNITORI E ACQUISTI</p><h1>Servizi Esterni</h1><p>Listini senza giacenza per animazione, catering e servizi acquistabili.</p></div>
        <div className="external-heading-controls">
          <button className="primary-button" type="button" onClick={() => { setActive('suppliers'); setCreateSupplierRequest((value) => value + 1); }}><Plus size={17} /> Nuovo fornitore</button>
          <div className="period-chip-switch" aria-label="Periodo visualizzato">{[['3', 'Ultimi 3 mesi'], ['6', 'Ultimi 6 mesi'], ['9', 'Ultimi 9 mesi'], ['12', 'Ultimi 12 mesi']].map(([value, label]) => <button type="button" key={value} data-period={`months-${value}`} className={monthCount === value ? 'active' : ''} onClick={() => setMonthCount(value)}>{label}</button>)}</div>
        </div>
      </div>
      <nav className="section-tabs external-service-tabs" aria-label="Sezioni servizi esterni">{tabs.map(({ id, label, icon: Icon }) => <button key={id} className={active === id ? 'active' : ''} onClick={() => setActive(id)}><Icon size={17} /><span>{label}</span>{id !== 'suppliers' && <strong className="tab-period-cost">{money(categoryCosts[id] || 0)}</strong>}</button>)}</nav>
      {active === 'suppliers' && <Suppliers suppliers={suppliers} setSuppliers={setSuppliers} services={services} monthlyCosts={monthlyCosts} monthCount={`Ultimi ${monthCount} mesi`} createRequest={createSupplierRequest} />}
      {active !== 'suppliers' && <ServiceList category={active} suppliers={suppliers} services={services} setServices={setServices} periodCost={categoryCosts[active] || 0} />}
    </div>
  );
}

export default ExternalServices;
import { randomUUID } from '../../uuid';
