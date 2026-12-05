import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CircleX, Copy, Eye, FileText, Plus, Printer, ReceiptText, Save, Trash2, X } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../auth';

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));
const localDate = () => new Date().toISOString().slice(0, 10);
const statuses = [
  ['draft', 'Bozza'], ['sent', 'Inviato'], ['accepted', 'Accettato'],
  ['rejected', 'Rifiutato'], ['expired', 'Scaduto'], ['converted', 'Convertito in Ordine'],
];
const emptyHeader = () => ({
  date: localDate(),
  customerName: '',
  customerReference: '',
  validityDate: '',
  notes: '',
  discountType: 'none',
  discountValue: 0,
  marginMode: 'markup',
  marginValue: 0,
});
const emptyLine = (family) => ({
  familyId: family?.id || '',
  shape: family?.defaultShape || family?.shapes?.[0] || '',
  material: family?.defaultMaterial || family?.materials?.[0] || '',
  finish: '',
  technique: family?.defaultTechnique || family?.techniques?.[0] || '',
  quantity: 100,
  personalizations: (family?.personalizations || []).map((field) => ({ code: field.code, value: '' })),
  pricingMode: 'markup',
  pricingValue: 100,
  manualPrice: '',
  discountType: 'none',
  discountValue: 0,
});

function QuoteLineEditor({ line, index, families, onChange, onRemove }) {
  const family = families.find((item) => item.id === line.familyId);
  const validTechniques = family?.techniques?.filter((technique) => family.compatibility?.[line.material]?.[technique]) || [];
  const finishes = family?.materialFinishes?.[line.material] || [];
  const patch = (changes) => onChange(index, { ...line, ...changes });
  const chooseFamily = (familyId) => {
    const next = families.find((item) => item.id === familyId);
    onChange(index, emptyLine(next));
  };
  return <section className="quote-line-editor">
    <div className="quote-line-heading"><span>Riga {index + 1}</span><button type="button" className="icon-button danger" onClick={() => onRemove(index)} aria-label={`Rimuovi riga ${index + 1}`}><Trash2 size={15} /></button></div>
    <div className="form-grid quote-line-grid">
      <label className="full-width">Famiglia prodotto *<select value={line.familyId} onChange={(event) => chooseFamily(event.target.value)} required><option value="">Seleziona famiglia</option>{families.map((item) => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</select></label>
      <label>Forma<select value={line.shape} onChange={(event) => patch({ shape: event.target.value })}>{family?.shapes?.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Materiale<select value={line.material} onChange={(event) => { const material = event.target.value; const techniques = family?.techniques?.filter((technique) => family.compatibility?.[material]?.[technique]) || []; patch({ material, technique: techniques.includes(line.technique) ? line.technique : techniques[0] || '', finish: '' }); }}>{family?.materials?.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Finitura<select value={line.finish} onChange={(event) => patch({ finish: event.target.value })}><option value="">Nessuna</option>{finishes.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Tecnica<select value={line.technique} onChange={(event) => patch({ technique: event.target.value })}>{validTechniques.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Quantità<input type="number" min="0.01" step="1" value={line.quantity} onChange={(event) => patch({ quantity: Number(event.target.value || 0) })} required /></label>
      <label>Calcolo prezzo<select value={line.pricingMode} onChange={(event) => patch({ pricingMode: event.target.value })}><option value="markup">Ricarico %</option><option value="margin">Margine %</option><option value="manual">Prezzo manuale</option></select></label>
      {line.pricingMode === 'manual'
        ? <label>Prezzo totale €<input type="number" min="0" step="0.01" value={line.manualPrice} onChange={(event) => patch({ manualPrice: Number(event.target.value || 0) })} /></label>
        : <label>Percentuale %<input type="number" min="0" max="10000" step="0.1" value={line.pricingValue} onChange={(event) => patch({ pricingValue: Number(event.target.value || 0) })} /></label>}
      <label>Sconto riga<select value={line.discountType} onChange={(event) => patch({ discountType: event.target.value })}><option value="none">Nessuno</option><option value="percentage">Percentuale</option><option value="fixed">Importo fisso</option></select></label>
      {line.discountType !== 'none' && <label>Valore sconto<input type="number" min="0" step="0.01" value={line.discountValue} onChange={(event) => patch({ discountValue: Number(event.target.value || 0) })} /></label>}
      {!!family?.personalizations?.length && <div className="quote-personalizations full-width"><strong>Personalizzazioni</strong><div>{family.personalizations.filter((field) => field.customerVisible).map((field) => {
        const value = line.personalizations.find((item) => item.code === field.code)?.value || '';
        return <label key={field.code}>{field.label}{field.required && ' *'}<input value={value} maxLength={field.maxLength || undefined} onChange={(event) => patch({ personalizations: family.personalizations.map((item) => {
          if (item.code !== field.code) return line.personalizations.find((valueItem) => valueItem.code === item.code) || { code: item.code, value: '' };
          return { code: item.code, value: event.target.value };
        }) })} required={field.required} /></label>;
      })}</div></div>}
    </div>
  </section>;
}

function QuoteEditor({ families, onClose, onCreated }) {
  const [header, setHeader] = useState(emptyHeader);
  const [lines, setLines] = useState([emptyLine(families[0])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await api('/api/quotes', { method: 'POST', body: JSON.stringify({ ...header, lines }) });
      onCreated(result.quote);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop quote-editor-backdrop" role="presentation" onMouseDown={onClose}>
    <section className="quote-editor-modal movement-modal" role="dialog" aria-modal="true" aria-labelledby="quote-editor-title" onMouseDown={(event) => event.stopPropagation()}>
      <header className="movement-modal-header"><div><p className="eyebrow">PREVENTIVO DA CONFIGURAZIONE</p><h2 id="quote-editor-title">Nuovo preventivo</h2><span>Il sistema salva uno snapshot immutabile di costi, tempi, lavorazioni e macchine.</span></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></header>
      <form onSubmit={save}>
        <div className="movement-modal-body quote-editor-body">
          <section className="quote-header-section component-modal-section">
            <div className="component-section-heading"><span>01</span><div><h3>Testata</h3><p>Dati cliente e validità</p></div></div>
            <div className="form-grid">
              <label>Data *<input type="date" value={header.date} onChange={(event) => setHeader({ ...header, date: event.target.value })} required /></label>
              <label>Validità<input type="date" min={header.date} value={header.validityDate} onChange={(event) => setHeader({ ...header, validityDate: event.target.value })} /></label>
              <label className="full-width">Cliente *<input value={header.customerName} onChange={(event) => setHeader({ ...header, customerName: event.target.value })} required autoFocus /></label>
              <label>Referente<input value={header.customerReference} onChange={(event) => setHeader({ ...header, customerReference: event.target.value })} /></label>
              <label>Sconto totale<select value={header.discountType} onChange={(event) => setHeader({ ...header, discountType: event.target.value })}><option value="none">Nessuno</option><option value="percentage">Percentuale</option><option value="fixed">Importo fisso</option></select></label>
              {header.discountType !== 'none' && <label>Valore sconto<input type="number" min="0" step="0.01" value={header.discountValue} onChange={(event) => setHeader({ ...header, discountValue: Number(event.target.value || 0) })} /></label>}
              <label className="full-width">Note<textarea rows="3" value={header.notes} onChange={(event) => setHeader({ ...header, notes: event.target.value })} /></label>
            </div>
          </section>
          <div className="quote-lines-heading"><div><p className="eyebrow">CONFIGURAZIONI</p><h3>Righe preventivo</h3></div><button type="button" className="secondary-button" onClick={() => setLines((items) => [...items, emptyLine(families[0])])}><Plus size={15} /> Aggiungi riga</button></div>
          {lines.map((line, index) => <QuoteLineEditor key={index} line={line} index={index} families={families} onChange={(itemIndex, next) => setLines((items) => items.map((item, indexValue) => indexValue === itemIndex ? next : item))} onRemove={(itemIndex) => setLines((items) => items.filter((_, indexValue) => indexValue !== itemIndex))} />)}
          {error && <div className="form-error" role="alert">{error}</div>}
        </div>
        <footer className="movement-modal-footer"><span className="movement-footer-state">I dati saranno congelati al momento del salvataggio</span><div><button type="button" className="secondary-button" onClick={onClose}>Annulla</button><button className="primary-button" disabled={saving || !lines.length}><Save size={16} /> {saving ? 'Creazione...' : 'Crea preventivo'}</button></div></footer>
      </form>
    </section>
  </div>;
}

function QuotePrint({ quote, onClose }) {
  return <div className="quote-print-overlay">
    <div className="quote-print-actions no-print"><button type="button" className="secondary-button" onClick={onClose}>Chiudi</button><button type="button" className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div>
    <section className="quote-print-sheet">
      <header><img src="/partyhouse-eventi-logo.png" alt="PartyHouse Eventi" /><div><p>PREVENTIVO</p><strong>{quote.number}</strong><span>{new Date(`${quote.date}T12:00:00`).toLocaleDateString('it-IT')}</span></div></header>
      <div className="quote-print-client"><div><span>Cliente</span><strong>{quote.customerName}</strong>{quote.customerReference && <small>{quote.customerReference}</small>}</div><div><span>Validità</span><strong>{quote.validityDate ? new Date(`${quote.validityDate}T12:00:00`).toLocaleDateString('it-IT') : 'Da concordare'}</strong></div></div>
      <div className="quote-print-lines">{quote.lines.map((line) => <article key={line.id}>
        {line.snapshot.family.images?.[0]?.data && <img src={line.snapshot.family.images[0].data} alt={line.snapshot.family.name} />}
        <div><h3>{line.snapshot.family.name}</h3><p>{line.snapshot.configuration.shape} · {line.snapshot.configuration.material} · {line.snapshot.configuration.finish || 'senza finitura'} · {line.snapshot.configuration.technique}</p><small>Quantità: {line.quantity}</small>{line.snapshot.personalizations.filter((field) => field.value).map((field) => <span key={field.code}>{field.label}: <strong>{field.value}</strong></span>)}</div>
        <strong>{money(line.lineTotal)}</strong>
      </article>)}</div>
      <div className="quote-print-totals"><span>Imponibile<strong>{money(quote.subtotal)}</strong></span>{quote.discountTotal > 0 && <span>Sconto<strong>− {money(quote.discountTotal)}</strong></span>}<span className="total">Totale preventivo<strong>{money(quote.total)}</strong></span></div>
      <p className="quote-print-validity">Validità: {quote.validityDate ? `fino al ${new Date(`${quote.validityDate}T12:00:00`).toLocaleDateString('it-IT')}` : 'da concordare'}.</p>
      {quote.notes && <div className="quote-print-notes"><strong>Note</strong><p>{quote.notes}</p></div>}
      <footer>PartyHouse Eventi · Preventivo {quote.number}</footer>
    </section>
  </div>;
}

export default function Quotes() {
  const { profile } = useAuth();
  const [quotes, setQuotes] = useState([]);
  const [families, setFamilies] = useState([]);
  const [selected, setSelected] = useState(null);
  const [printing, setPrinting] = useState(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [message, setMessage] = useState('');
  const load = async () => {
    try {
      const [quoteData, familyData] = await Promise.all([
        api('/api/quotes'),
        api('/api/configurable-product-families'),
      ]);
      setQuotes(quoteData.quotes || []);
      setFamilies(familyData.families || []);
    } catch (error) {
      setMessage(error.message);
    }
  };
  useEffect(() => { if (profile?.role === 'admin') load(); }, [profile?.role]);
  const visible = useMemo(() => quotes.filter((quote) =>
    (!statusFilter || quote.status === statusFilter)
    && `${quote.number} ${quote.customerName} ${quote.customerReference}`.toLocaleLowerCase('it').includes(search.toLocaleLowerCase('it'))),
  [quotes, search, statusFilter]);
  const setStatus = async (quote, status) => {
    try {
      const result = await api(`/api/quotes/${quote.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setQuotes((items) => items.map((item) => item.id === quote.id ? result.quote : item));
      if (selected?.id === quote.id) setSelected(result.quote);
    } catch (error) { setMessage(error.message); }
  };
  const duplicate = async (quote) => {
    try {
      const result = await api(`/api/quotes/${quote.id}/duplicate`, { method: 'POST' });
      setQuotes((items) => [result.quote, ...items]);
      setSelected(result.quote);
      setMessage('Preventivo duplicato con nuovo numero e nuova data.');
    } catch (error) { setMessage(error.message); }
  };

  if (profile?.role !== 'admin') return <section className="settings-card"><div className="warehouse-empty"><FileText size={28} /><strong>Area riservata</strong><p>I preventivi sono accessibili agli amministratori.</p></div></section>;

  return <div className="quotes-page section-page">
    <div className="partyhouse-heading warehouse-heading"><div className="section-hero-icon"><ReceiptText size={30} /></div><div><p className="eyebrow">COMMERCIALE INTERNO</p><h1>Preventivi</h1><p>Configurazioni, snapshot, tempi e costi interni congelati.</p></div><button type="button" className="primary-button" disabled={!families.length} onClick={() => setCreating(true)}><Plus size={17} /> Nuovo preventivo</button></div>
    <section className="warehouse-folder quotes-folder">
      <div className="warehouse-section-heading"><div><span className="warehouse-section-icon product"><FileText size={21} /></span><div><h2>Archivio preventivi</h2><p>{quotes.length} documenti · snapshot immutabili</p></div></div></div>
      <div className="warehouse-product-toolbar"><div className="warehouse-search prominent"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca numero, cliente o referente..." /></div><div className="warehouse-filter-group"><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">Tutti gli stati</option>{statuses.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div></div>
      {!visible.length && <div className="warehouse-empty"><FileText size={28} /><strong>{quotes.length ? 'Nessun preventivo trovato' : 'Nessun preventivo'}</strong><p>Crea il primo preventivo partendo da una famiglia configurabile.</p></div>}
      {!!visible.length && <div className="quotes-table-wrap"><table className="clients-table"><thead><tr><th>Numero</th><th>Data</th><th>Cliente</th><th>Configurazioni</th><th>Totale</th><th>Disponibilità</th><th>Stato</th><th>Azioni</th></tr></thead><tbody>{visible.map((quote) => <tr key={quote.id}>
        <td><strong>{quote.number}</strong></td><td>{new Date(`${quote.date}T12:00:00`).toLocaleDateString('it-IT')}</td><td><strong>{quote.customerName}</strong><small>{quote.customerReference || '—'}</small></td><td>{quote.lines.length}</td><td><strong>{money(quote.total)}</strong></td><td><span className={`quote-availability ${quote.availabilityStatus}`}>{quote.availabilityStatus === 'available' ? 'Disponibile' : quote.availabilityStatus === 'limited' ? 'Con limitazioni' : 'Non realizzabile'}</span></td><td><select className={`quote-status-select ${quote.status}`} value={quote.status} onChange={(event) => setStatus(quote, event.target.value)}>{statuses.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></td><td><div className="row-actions"><button type="button" onClick={() => setSelected(quote)} aria-label={`Apri ${quote.number}`}><Eye size={14} /></button><button type="button" onClick={() => setPrinting(quote)} aria-label={`Stampa ${quote.number}`}><Printer size={14} /></button><button type="button" onClick={() => duplicate(quote)} aria-label={`Duplica ${quote.number}`}><Copy size={14} /></button></div></td>
      </tr>)}</tbody></table></div>}
    </section>
    {message && <div className="settings-user-message" role="status">{message}</div>}
    {creating && <QuoteEditor families={families} onClose={() => setCreating(false)} onCreated={(quote) => { setQuotes((items) => [quote, ...items]); setSelected(quote); setCreating(false); setMessage(`Preventivo ${quote.number} creato.`); }} />}
    {selected && !printing && <div className="modal-backdrop quote-detail-backdrop"><section className="client-modal quote-detail-modal"><div className="modal-heading"><div><p className="eyebrow">DETTAGLIO PREVENTIVO</p><h2>{selected.number}</h2></div><button type="button" className="icon-button" onClick={() => setSelected(null)}><X size={19} /></button></div><div className="quote-detail-header"><div><span>Cliente</span><strong>{selected.customerName}</strong><small>{selected.customerReference || '—'}</small></div><div><span>Stato</span><strong>{statuses.find(([id]) => id === selected.status)?.[1]}</strong></div><div><span>Totale</span><strong>{money(selected.total)}</strong></div><div><span>Tempo stimato</span><strong>{selected.estimatedMinutes.toLocaleString('it-IT')} min</strong></div></div><div className="quote-detail-lines">{selected.lines.map((line) => <article key={line.id}><div><strong>{line.description}</strong><small>{line.quantity} pezzi</small><span>{line.availabilityReason}</span></div><div><strong>{money(line.lineTotal)}</strong><small>Interno: {money(line.internalCost)}</small></div><details><summary>Snapshot tecnico</summary><div><span>Tempi: {line.estimatedMinutes} min</span><span>Materiali: {money(line.snapshot.costs.materialCost)}</span><span>Lavorazioni: {money(line.snapshot.costs.laborCost)}</span><span>Accessori: {money(line.snapshot.costs.accessoryCost)}</span><span>Extra: {money(line.snapshot.costs.extraCost)}</span><span>Regola: {line.snapshot.rule.name}</span>{line.snapshot.processes.map((process) => <p key={`${line.id}-${process.sequence}`}><strong>{process.name}</strong> · {process.totalMinutes} min · {process.machine?.name || 'Nessuna macchina'}</p>)}</div></details></article>)}</div><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => duplicate(selected)}><Copy size={15} /> Duplica</button><button type="button" className="secondary-button" onClick={() => setPrinting(selected)}><Printer size={15} /> Genera PDF</button><button type="button" className="primary-button" disabled={selected.status !== 'accepted'} onClick={() => setMessage('Il modulo Ordini non è ancora disponibile. Il preventivo resta preservato per la futura conversione.')} title="Il modulo Ordini non è ancora disponibile">CONVERTI IN ORDINE</button></div></section></div>}
    {printing && <QuotePrint quote={printing} onClose={() => setPrinting(null)} />}
  </div>;
}
