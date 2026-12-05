import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Eye, FileText, PackageCheck, Plus, Printer, Settings2, ShoppingBag, X } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../auth';

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));
const statuses = [
  ['draft', 'Bozza'], ['confirmed', 'Confermato'], ['in_production', 'In Produzione'],
  ['ready', 'Pronto'], ['delivered', 'Consegnato'], ['cancelled', 'Annullato'], ['archived', 'Archiviato'],
];
const emptyLine = (family) => ({
  familyId: family?.id || '',
  shape: family?.defaultShape || family?.shapes?.[0] || '',
  material: family?.defaultMaterial || family?.materials?.[0] || '',
  finish: '',
  technique: family?.defaultTechnique || family?.techniques?.[0] || '',
  selectedParameters: Object.fromEntries((family?.configurationParameters || []).map((parameter) => [
    parameter.code, parameter.values?.[0] || '',
  ])),
  quantity: 100,
  urgent: false,
  selectedExtraCodes: (family?.extras || []).filter((extra) => extra.required).map((extra) => extra.code),
  personalizations: (family?.personalizations || []).map((field) => ({ code: field.code, value: '' })),
  pricingMode: 'markup',
  pricingValue: 100,
  attachments: [],
});

function OrderLineEditor({ line, index, families, onChange }) {
  const family = families.find((item) => item.id === line.familyId);
  const configurable = family?.productType !== 'STANDARD';
  const offer = family?.catalogOffers?.filter((item) =>
    !configurable
      ? !item.shape && !item.material && !item.finish && !item.technique
      : (!item.shape || item.shape === line.shape)
        && item.material === line.material
        && (!item.finish || item.finish === line.finish)
        && item.technique === line.technique
        && (family?.configurationParameters || []).every((parameter) =>
          !item.selectedParameters?.[parameter.code]
            || item.selectedParameters[parameter.code] === line.selectedParameters?.[parameter.code]))
    .sort((a, b) => Number(Boolean(b.shape)) + Number(Boolean(b.finish)) - Number(Boolean(a.shape)) - Number(Boolean(a.finish)))[0];
  const techniques = family?.techniques?.filter((technique) => family.compatibility?.[line.material]?.[technique]) || [];
  const finishes = family?.materialFinishes?.[line.material] || [];
  const patch = (changes) => onChange(index, { ...line, ...changes });
  const chooseFiles = (event) => {
    const files = [...(event.target.files || [])];
    const valid = files.filter((file) => ['application/pdf', 'image/svg+xml', 'image/png', 'image/jpeg', 'image/jpg', 'application/postscript', 'application/zip', 'application/x-zip-compressed'].includes(file.type)
      || /\.(pdf|svg|ai|png|jpe?g|zip)$/i.test(file.name));
    Promise.all(valid.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, data: String(reader.result) });
      reader.readAsDataURL(file);
    }))).then((attachments) => patch({ attachments: [...line.attachments, ...attachments] }));
  };
  const updatePersonalization = (field, value) => {
    const personalizations = (family?.personalizations || []).map((item) => {
      const current = line.personalizations.find((entry) => entry.code === item.code);
      return item.code === field.code ? { code: item.code, value } : current || { code: item.code, value: '' };
    });
    patch({ personalizations });
  };
  const choosePersonalizationFile = (field, event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const allowed = (field.allowedExtensions || []).map((extension) => String(extension).toLowerCase());
    const extension = `.${file.name.split('.').pop()}`.toLowerCase();
    if (allowed.length && !allowed.includes(extension)) {
      event.target.value = '';
      return window.alert(`Formato non consentito per ${field.label}.`);
    }
    if (field.maxFileBytes && file.size > field.maxFileBytes) {
      event.target.value = '';
      return window.alert(`${field.label} supera la dimensione massima consentita.`);
    }
    const reader = new FileReader();
    reader.onerror = () => window.alert(`Impossibile leggere ${file.name}.`);
    reader.onload = () => {
      const attachment = { name: file.name, type: file.type, size: file.size, data: String(reader.result), personalizationCode: field.code };
      const personalizations = (family?.personalizations || []).map((item) => {
        const current = line.personalizations.find((entry) => entry.code === item.code);
        return item.code === field.code ? { code: item.code, value: file.name } : current || { code: item.code, value: '' };
      });
      patch({
        personalizations,
        attachments: [...line.attachments.filter((item) => item.personalizationCode !== field.code), attachment],
      });
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };
  const personalizationInput = (field) => {
    const value = line.personalizations.find((item) => item.code === field.code)?.value || '';
    const shared = {
      value,
      required: field.required,
      onChange: (event) => updatePersonalization(field, event.target.value),
    };
    if (['logo', 'image', 'pdf', 'svg', 'ai', 'vector'].includes(field.fieldType)) {
      return <input type="file" accept={(field.allowedExtensions || []).join(',')} onChange={(event) => choosePersonalizationFile(field, event)} required={field.required && !value} />;
    }
    if (field.fieldType === 'select') return <select {...shared}><option value="">Seleziona</option>{(field.options || []).map((option) => <option key={option} value={option}>{option}</option>)}</select>;
    if (field.fieldType === 'number') return <input type="number" {...shared} />;
    if (field.fieldType === 'date') return <input type="date" {...shared} />;
    if (field.fieldType === 'color') return <input type="color" {...shared} />;
    return <input type="text" maxLength={field.maxLength || undefined} {...shared} />;
  };
  return <section className="order-line-editor">
    <div className="quote-line-heading"><span>Configurazione {index + 1}</span><span className="order-catalog-badge">Catalogo</span></div>
    <div className="form-grid quote-line-grid">
      <label className="full-width">Prodotto *<select value={line.familyId} onChange={(event) => onChange(index, emptyLine(families.find((item) => item.id === event.target.value)))} required><option value="">Seleziona prodotto</option>{families.map((item) => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</select></label>
      {configurable && <><label>Forma<select value={line.shape} onChange={(event) => patch({ shape: event.target.value })}>{family?.shapes?.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Materiale<select value={line.material} onChange={(event) => { const material = event.target.value; const allowed = family?.techniques?.filter((technique) => family.compatibility?.[material]?.[technique]) || []; patch({ material, finish: '', technique: allowed.includes(line.technique) ? line.technique : allowed[0] || '' }); }}>{family?.materials?.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Finitura<select value={line.finish} onChange={(event) => patch({ finish: event.target.value })}><option value="">Nessuna</option>{finishes.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Lavorazione<select value={line.technique} onChange={(event) => patch({ technique: event.target.value })}>{techniques.map((item) => <option key={item}>{item}</option>)}</select></label>
      {(family?.configurationParameters || []).map((parameter) => <label key={parameter.code}>{parameter.label}<select value={line.selectedParameters?.[parameter.code] || ''} onChange={(event) => patch({ selectedParameters: { ...(line.selectedParameters || {}), [parameter.code]: event.target.value } })}><option value="">Seleziona</option>{(parameter.values || []).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>)}</>}
      <label>Quantità<input type="number" min="1" step="1" value={line.quantity} onChange={(event) => patch({ quantity: Number(event.target.value || 0) })} required /></label>
      <label className="form-checkbox order-line-urgent"><input type="checkbox" checked={Boolean(line.urgent)} disabled={offer && !offer.urgentAvailable} onChange={(event) => patch({ urgent: event.target.checked })} /><span><strong>Urgente</strong><small>{offer?.urgentAvailable ? `${offer.urgentWorkingDays} giorni · ${money(offer.urgentSurchargeType === 'per_piece' ? offer.urgentSurchargeValue : 0)}${offer.urgentSurchargeType === 'percentage' ? ` · ${offer.urgentSurchargeValue}%` : ' / pezzo'}` : 'Non disponibile'}</small></span></label>
      <div className="order-line-offer full-width">{offer ? <>
        <CheckCircle2 size={14} /><span>Listino pubblicato · minimo {offer.minimumQuantity} pz · multipli di {offer.quantityMultiple}{offer.maximumQuantity ? ` · massimo ${offer.maximumQuantity} pz` : ''}</span>
        <span>{offer.priceTiers.map((tier) => `${tier.minimumQuantity}${tier.maximumQuantity ? `-${tier.maximumQuantity}` : '+'} = ${money(tier.unitPrice)}/pz`).join(' · ')}</span>
      </> : <span>Configurazione non vendibile: completa il listino catalogo.</span>}</div>
      {!!family?.extras?.length && <div className="order-extra-options full-width"><strong>Extra</strong><div>{family.extras.map((extra) => <label key={extra.code}><input type="checkbox" checked={extra.required || (line.selectedExtraCodes || []).includes(extra.code)} disabled={extra.required} onChange={(event) => patch({ selectedExtraCodes: event.target.checked ? [...(line.selectedExtraCodes || []), extra.code] : (line.selectedExtraCodes || []).filter((code) => code !== extra.code) })} /><span>{extra.label}<small>{money(extra.salePrice)}{extra.quantityBased ? ' / pezzo' : ''}{extra.required ? ' · obbligatorio' : ''}</small></span></label>)}</div></div>}
      {!!family?.personalizations?.length && <div className="quote-personalizations full-width"><strong>Personalizzazioni</strong><div>{family.personalizations.filter((field) => field.customerVisible).map((field) => <label key={field.code}>{field.label}{field.required && ' *'}{personalizationInput(field)}</label>)}</div></div>}
      <label className="full-width order-attachments">Allegati PDF, SVG, AI, PNG, JPG, ZIP<input type="file" multiple accept=".pdf,.svg,.ai,.png,.jpg,.jpeg,.zip,application/pdf,image/svg+xml,image/png,image/jpeg,application/zip" onChange={chooseFiles} />{line.attachments.map((file, attachmentIndex) => <span key={`${file.name}-${attachmentIndex}`}><FileText size={13} />{file.name} · {(file.size / 1024).toFixed(0)} KB<button type="button" onClick={() => patch({ attachments: line.attachments.filter((_, itemIndex) => itemIndex !== attachmentIndex) })}><X size={12} /></button></span>)}</label>
    </div>
  </section>;
}

function OrderEditor({ families, onClose, onCreated }) {
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    customerName: '', customerReference: '', priority: 'normal',
    requestedDate: '', expectedDeliveryDate: '', internalNotes: '', customerNotes: '',
  });
  const [lines, setLines] = useState([emptyLine(families[0])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [simulation, setSimulation] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const simulate = async () => {
    setSimulating(true);
    setError('');
    setSimulation(null);
    try {
      const result = await api('/api/orders/simulate', {
        method: 'POST',
        body: JSON.stringify({ date: form.date, lines }),
      });
      setSimulation(result.simulation);
      setForm((current) => ({ ...current, expectedDeliveryDate: result.simulation.expectedDeliveryDate }));
    } catch (simulationError) { setError(simulationError.message); }
    finally { setSimulating(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await api('/api/orders', { method: 'POST', body: JSON.stringify({ ...form, lines }) });
      onCreated(result.order);
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop quote-editor-backdrop"><section className="quote-editor-modal movement-modal" role="dialog" aria-modal="true">
    <header className="movement-modal-header"><div><p className="eyebrow">ORDINE DA CATALOGO</p><h2>Nuovo ordine</h2><span>La configurazione genera automaticamente lavorazioni, macchine, tempi e prezzo catalogo.</span></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></header>
    <form onSubmit={submit}><div className="movement-modal-body quote-editor-body">
      <section className="component-modal-section"><div className="component-section-heading"><span>01</span><div><h3>Testata ordine</h3><p>Dati cliente e consegna</p></div></div><div className="form-grid">
        <label>Data ordine<input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} required /></label>
        <label>Priorità<select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option value="low">Bassa</option><option value="normal">Normale</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></label>
        <label className="full-width">Cliente *<input value={form.customerName} onChange={(event) => setForm({ ...form, customerName: event.target.value })} required autoFocus /></label>
        <label>Referente<input value={form.customerReference} onChange={(event) => setForm({ ...form, customerReference: event.target.value })} /></label>
        <label>Data richiesta cliente<input type="date" value={form.requestedDate} onChange={(event) => setForm({ ...form, requestedDate: event.target.value })} /></label>
        <label>Consegna prevista<input type="date" value={form.expectedDeliveryDate} readOnly title="Calcolata automaticamente dal listino e dalla quantità" /></label>
        <label>Note interne<textarea rows="3" value={form.internalNotes} onChange={(event) => setForm({ ...form, internalNotes: event.target.value })} /></label>
        <label>Note cliente<textarea rows="3" value={form.customerNotes} onChange={(event) => setForm({ ...form, customerNotes: event.target.value })} /></label>
      </div></section>
      <div className="quote-lines-heading"><div><p className="eyebrow">CONFIGURAZIONI</p><h3>Righe ordine</h3></div><div><button type="button" className="secondary-button" onClick={simulate} disabled={simulating}><Settings2 size={15} /> {simulating ? 'Calcolo...' : 'Calcola ordine'}</button><button type="button" className="secondary-button" onClick={() => { setSimulation(null); setLines((items) => [...items, emptyLine(families[0])]); }}><Plus size={15} /> Aggiungi configurazione</button></div></div>
      {lines.map((line, index) => <OrderLineEditor key={index} line={line} index={index} families={families} onChange={(lineIndex, next) => { setSimulation(null); setLines((items) => items.map((item, itemIndex) => itemIndex === lineIndex ? next : item)); }} />)}
      {simulation && <section className={`order-simulation-summary ${simulation.availabilityStatus}`}>
        <div><span>Disponibilità</span><strong>{simulation.availabilityStatus === 'available' ? 'Disponibile' : simulation.availabilityStatus === 'limited' ? 'Disponibile con limitazioni' : 'Non disponibile'}</strong></div>
        <div><span>Totale catalogo</span><strong>{money(simulation.saleTotal)}</strong></div>
        <div><span>Consegna prevista</span><strong>{new Date(`${simulation.expectedDeliveryDate}T12:00:00`).toLocaleDateString('it-IT')}</strong></div>
        <div><span>Magazzino</span><strong>Simulazione soltanto</strong></div>
        {simulation.lines.map((line, index) => <p key={`${line.description}-${index}`}><strong>{line.description}:</strong> {line.quantity} pz × {money(line.unitSalePrice)} · {line.workingDays} giorni lavorativi · {line.processes.map((process) => process.name).join(', ')}</p>)}
      </section>}
      {error && <div className="form-error" role="alert">{error}</div>}
    </div><footer className="movement-modal-footer"><span className="movement-footer-state">Nessun preventivo, prenotazione o scarico reale generato</span><div><button type="button" className="secondary-button" onClick={onClose}>Annulla</button><button className="primary-button" disabled={saving}><ShoppingBag size={16} /> {saving ? 'Creazione...' : 'Crea ordine'}</button></div></footer></form>
  </section></div>;
}

function OrderPrint({ order, onClose }) {
  return <div className="quote-print-overlay"><div className="quote-print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div><section className="quote-print-sheet">
    <header><img src="/partyhouse-eventi-logo.png" alt="PartyHouse Eventi" /><div><p>ORDINE</p><strong>{order.number}</strong><span>{new Date(`${order.date}T12:00:00`).toLocaleDateString('it-IT')}</span></div></header>
    <div className="quote-print-client"><div><span>Cliente</span><strong>{order.customerName}</strong>{order.customerReference && <small>{order.customerReference}</small>}</div><div><span>Consegna prevista</span><strong>{order.expectedDeliveryDate ? new Date(`${order.expectedDeliveryDate}T12:00:00`).toLocaleDateString('it-IT') : 'Da definire'}</strong></div></div>
    <div className="quote-print-lines">{order.lines.map((line) => {
      const image = line.snapshot.configurationImage?.data ? line.snapshot.configurationImage : line.snapshot.family.images?.[0];
      return <article key={line.id}>{image?.data && <img src={image.data} alt={line.snapshot.family.name} />}<div><h3>{line.snapshot.family.name}</h3><p>{line.snapshot.configuration.shape} · {line.snapshot.configuration.material} · {line.snapshot.configuration.finish || 'senza finitura'} · {line.snapshot.configuration.technique}</p><small>Quantità: {line.quantity} · Prezzo unitario: {money(line.unitSalePrice)}</small>{line.snapshot.personalizations.filter((field) => field.value).map((field) => <span key={field.code}>{field.label}: <strong>{field.value}</strong></span> )}</div><strong>{money(line.salePrice)}</strong></article>;
    })}</div>
    <div className="quote-print-totals">{order.lines.some((line) => line.urgent) && <span><b>Urgenza catalogo</b><b>{money(order.lines.reduce((sum, line) => sum + Number(line.snapshot.catalogPricing?.urgentSurcharge || 0), 0))}</b></span>}<span className="total"><b>Totale ordine</b><b>{money(order.saleTotal)}</b></span></div>
    {order.customerNotes && <div className="quote-print-notes"><strong>Note cliente</strong><p>{order.customerNotes}</p></div>}<footer>PartyHouse Eventi · Ordine {order.number}</footer>
  </section></div>;
}

export default function Orders() {
  const { profile } = useAuth();
  const [orders, setOrders] = useState([]);
  const [families, setFamilies] = useState([]);
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const [printing, setPrinting] = useState(null);
  const [message, setMessage] = useState('');
  const load = async () => {
    try {
      const [orderData, familyData] = await Promise.all([api('/api/orders'), api('/api/configurable-product-families')]);
      setOrders(orderData.orders || []);
      setFamilies(familyData.families || []);
    } catch (error) { setMessage(error.message); }
  };
  useEffect(() => { if (profile?.role === 'admin') load(); }, [profile?.role]);
  const status = async (order, value) => {
    try {
      const result = await api(`/api/orders/${order.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: value }) });
      setOrders((items) => items.map((item) => item.id === order.id ? result.order : item));
      if (selected?.id === order.id) setSelected(result.order);
    } catch (error) { setMessage(error.message); }
  };
  if (profile?.role !== 'admin') return <section className="settings-card"><div className="warehouse-empty"><ShoppingBag size={28} /><strong>Area riservata</strong><p>Gli ordini da catalogo sono disponibili agli amministratori.</p></div></section>;
  return <div className="orders-page section-page">
    <div className="partyhouse-heading warehouse-heading"><div className="section-hero-icon"><ShoppingBag size={30} /></div><div><p className="eyebrow">ORDINI DA CATALOGO</p><h1>Ordini</h1><p>Configurazioni complete senza preventivo, con snapshot e simulazione produttiva.</p></div><button className="primary-button" type="button" disabled={!families.length} onClick={() => setCreating(true)}><Plus size={17} /> Nuovo ordine</button></div>
    <section className="warehouse-folder"><div className="warehouse-section-heading"><div><span className="warehouse-section-icon product"><PackageCheck size={21} /></span><div><h2>Ordini catalogo</h2><p>{orders.length} ordini · nessuno scarico reale</p></div></div></div>
      {!orders.length && <div className="warehouse-empty"><ShoppingBag size={28} /><strong>Nessun ordine</strong><p>Crea un ordine direttamente da una famiglia configurabile.</p></div>}
      {!!orders.length && <div className="orders-table-wrap"><table className="clients-table"><thead><tr><th>Numero</th><th>Data</th><th>Cliente</th><th>Configurazioni</th><th>Prezzo</th><th>Disponibilità</th><th>Stato</th><th>Azioni</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id}><td><strong>{order.number}</strong></td><td>{new Date(`${order.date}T12:00:00`).toLocaleDateString('it-IT')}</td><td><strong>{order.customerName}</strong><small>{order.customerReference || '—'}</small></td><td>{order.lines.length}</td><td><strong>{money(order.saleTotal)}</strong></td><td><span className={`quote-availability ${order.availabilityStatus}`}>{order.availabilityStatus === 'available' ? 'Disponibile' : order.availabilityStatus === 'limited' ? 'Con limitazioni' : 'Non disponibile'}</span></td><td><select className="quote-status-select" value={order.status} onChange={(event) => status(order, event.target.value)}>{statuses.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></td><td><div className="row-actions"><button type="button" onClick={() => setSelected(order)}><Eye size={14} /></button><button type="button" onClick={() => setPrinting(order)}><Printer size={14} /></button></div></td></tr>)}</tbody></table></div>}
    </section>
    {message && <div className="settings-user-message" role="status">{message}</div>}
    {creating && <OrderEditor families={families} onClose={() => setCreating(false)} onCreated={(order) => { setOrders((items) => [order, ...items]); setSelected(order); setCreating(false); }} />}
    {selected && !printing && <div className="modal-backdrop quote-detail-backdrop"><section className="client-modal quote-detail-modal"><div className="modal-heading"><div><p className="eyebrow">DETTAGLIO ORDINE</p><h2>{selected.number}</h2></div><button className="icon-button" onClick={() => setSelected(null)}><X size={19} /></button></div><div className="quote-detail-header"><div><span>Cliente</span><strong>{selected.customerName}</strong></div><div><span>Prezzo catalogo</span><strong>{money(selected.saleTotal)}</strong></div><div><span>Costo interno</span><strong>{money(selected.internalTotal)}</strong></div><div><span>Margine</span><strong>{money(selected.marginTotal)}</strong></div></div><div className="quote-detail-lines">{selected.lines.map((line) => <article key={line.id}><div><strong>{line.description}</strong><small>{line.quantity} pezzi · {line.estimatedMinutes} min</small><span>{line.availabilityReason}</span></div><div><strong>{money(line.salePrice)}</strong><small>Interno {money(line.internalCost)}</small></div><details><summary>Simulazione materiali e fasi</summary><div><span>Materiali: {money(line.snapshot.costs.materialCost)}</span><span>Lavorazioni: {money(line.snapshot.costs.laborCost)}</span><span>Accessori: {money(line.snapshot.costs.accessoryCost)}</span>{line.processes.map((process) => <p key={process.id}><Settings2 size={11} /> {process.sequence + 1}. <strong>{process.name}</strong> · {process.snapshot.machine?.name || 'Nessuna macchina'} · {process.snapshot.totalMinutes} min</p>)}</div></details></article>)}</div><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setPrinting(selected)}><Printer size={15} /> Stampa ordine</button></div></section></div>}
    {printing && <OrderPrint order={printing} onClose={() => setPrinting(null)} />}
  </div>;
}
