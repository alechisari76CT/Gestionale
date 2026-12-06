import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  Building2,
  ChevronRight,
  Edit3,
  Euro,
  Filter,
  History,
  Image as ImageIcon,
  ImagePlus,
  Package,
  PackageCheck,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';

const STORAGE = {
  suppliers: 'warehouse-suppliers',
  products: 'warehouse-products',
  movements: 'warehouse-movements',
};

const emptySupplier = { company: '', address: '', phone: '', email: '' };
const emptyProduct = {
  code: '',
  name: '',
  description: '',
  category: '',
  supplierId: '',
  unit: 'pz',
  price: '',
  lastCost: '',
  attentionMin: '',
  alarmMin: '',
  portioned: false,
  unloadStep: '1',
  notes: '',
  image: null,
};

function readStorage(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function money(value) {
  return new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(value || 0);
}

function Modal({ title, eyebrow, onClose, children, className = '' }) {
  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className={`warehouse-modal client-modal ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby="warehouse-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div><p className="eyebrow">{eyebrow}</p><h2 id="warehouse-modal-title">{title}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

function SupplierModal({ supplier, onClose, onSave }) {
  const [form, setForm] = useState(supplier ?? emptySupplier);
  const update = (event) => setForm({ ...form, [event.target.name]: event.target.value });

  return (
    <Modal title={supplier ? 'Modifica fornitore' : 'Nuovo fornitore'} eyebrow="ANAGRAFICA FORNITORE" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSave(form); }}>
        <div className="form-grid">
          <label className="full-width">Ragione sociale *<input name="company" value={form.company} onChange={update} placeholder="Rossi Forniture S.r.l." required autoFocus /></label>
          <label className="full-width">Indirizzo<input name="address" value={form.address} onChange={update} placeholder="Via, CAP, città" /></label>
          <label>Telefono<input name="phone" type="tel" value={form.phone} onChange={update} placeholder="+39 02 1234567" /></label>
          <label>Email<input name="email" type="email" value={form.email} onChange={update} placeholder="info@fornitore.it" /></label>
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Annulla</button>
          <button type="submit" className="primary-button">{supplier ? 'Salva modifiche' : 'Aggiungi fornitore'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Suppliers({ suppliers, setSuppliers, products }) {
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState('');
  const visible = suppliers.filter((supplier) => `${supplier.company} ${supplier.address} ${supplier.phone} ${supplier.email}`.toLowerCase().includes(search.toLowerCase()));

  const save = (supplier) => {
    setSuppliers((items) => editing
      ? items.map((item) => item.id === editing.id ? { ...supplier, id: item.id } : item)
      : [...items, { ...supplier, id: randomUUID() }]);
    setModal(false);
    setEditing(null);
  };

  const remove = (supplier) => {
    const linkedProducts = products.filter((product) => product.supplierId === supplier.id).length;
    if (linkedProducts) {
      window.alert(`Non puoi eliminare ${supplier.company}: è collegato a ${linkedProducts} schede prodotto.`);
      return;
    }
    if (window.confirm(`Eliminare il fornitore ${supplier.company}?`)) {
      setSuppliers((items) => items.filter((item) => item.id !== supplier.id));
    }
  };

  return (
    <section className="warehouse-folder">
      <div className="warehouse-section-heading">
        <div><span className="warehouse-section-icon supplier"><Building2 size={21} /></span><div><h2>Fornitori</h2><p>{suppliers.length} anagrafiche registrate</p></div></div>
        <button className="primary-button" onClick={() => { setEditing(null); setModal(true); }}><Plus size={17} /> Nuovo fornitore</button>
      </div>
      <div className="warehouse-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca fornitore..." /></div>
      <div className="warehouse-list">
        {visible.map((supplier) => (
          <article className="supplier-row" key={supplier.id}>
            <span className="supplier-avatar"><Building2 size={19} /></span>
            <div className="supplier-main"><strong>{supplier.company}</strong><small>{supplier.address || 'Indirizzo non inserito'}</small></div>
            <div className="supplier-contact"><strong>{supplier.phone || '—'}</strong><small>{supplier.email || '—'}</small></div>
            <div className="row-actions">
              <button onClick={() => { setEditing(supplier); setModal(true); }} aria-label={`Modifica ${supplier.company}`}><Edit3 size={15} /></button>
              <button className="danger" onClick={() => remove(supplier)} aria-label={`Elimina ${supplier.company}`}><Trash2 size={15} /></button>
            </div>
          </article>
        ))}
        {!visible.length && <div className="warehouse-empty"><Building2 size={27} /><strong>{suppliers.length ? 'Nessun fornitore trovato' : 'Nessun fornitore inserito'}</strong><p>Aggiungi i dati anagrafici del tuo primo fornitore.</p></div>}
      </div>
      {modal && <SupplierModal supplier={editing} onClose={() => { setModal(false); setEditing(null); }} onSave={save} />}
    </section>
  );
}

function ProductImageUploader({ image, onChange }) {
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  const loadImage = (file) => {
    setError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Formato non valido. Usa JPG, JPEG, PNG o WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('L’immagine supera il limite massimo di 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setError('Impossibile leggere l’immagine selezionata.');
    reader.onload = () => {
      const result = String(reader.result);
      const preview = new Image();
      preview.onerror = () => setError('Il file non contiene un’immagine valida.');
      preview.onload = () => {
        const maxSide = 1200;
        const scale = Math.min(1, maxSide / Math.max(preview.naturalWidth, preview.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(preview.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(preview.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          onChange({ name: file.name, type: file.type, data: result });
          return;
        }
        context.drawImage(preview, 0, 0, canvas.width, canvas.height);
        onChange({
          name: file.name,
          type: 'image/webp',
          data: canvas.toDataURL('image/webp', 0.84),
        });
      };
      preview.src = result;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="warehouse-image-editor">
      <div className={`warehouse-product-image-preview${image ? ' has-image' : ''}`}>
        {image?.data ? <img src={image.data} alt="Anteprima prodotto" /> : <><ImageIcon size={34} /><strong>Nessuna immagine</strong><small>Anteprima prodotto</small></>}
      </div>
      <div className="warehouse-image-controls">
        <label
          className={`warehouse-image-dropzone${dragging ? ' dragging' : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            loadImage(event.dataTransfer.files?.[0]);
          }}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(event) => loadImage(event.target.files?.[0])}
          />
          <UploadCloud size={22} />
          <strong>{image ? 'Sostituisci immagine' : 'Trascina qui un’immagine'}</strong>
          <span>oppure selezionala dal dispositivo</span>
          <small>JPG, JPEG, PNG o WEBP · massimo 2 MB</small>
        </label>
        {image && <div className="warehouse-image-file">
          <ImagePlus size={15} /><span>{image.name || 'Immagine prodotto'}</span>
          <button type="button" className="secondary-button danger" onClick={() => onChange(null)}><Trash2 size={14} /> Rimuovi</button>
        </div>}
        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
    </div>
  );
}

function ProductThumbnail({ image, code }) {
  return <div className={`warehouse-product-thumbnail${image?.data ? '' : ' empty'}`}>
    {image?.data ? <img src={image.data} alt={code ? `Prodotto ${code}` : 'Prodotto'} loading="lazy" /> : <Package size={24} />}
  </div>;
}

function ProductModal({ product, suppliers, quantity = 0, onClose, onSave }) {
  const [form, setForm] = useState(product ? { ...emptyProduct, ...product } : { ...emptyProduct });
  const update = (event) => setForm({ ...form, [event.target.name]: event.target.value });

  return (
    <Modal title={product ? 'Modifica scheda prodotto' : 'Nuova scheda prodotto'} eyebrow="ANAGRAFICA PRODOTTO" className="warehouse-product-modal" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSave(form); }}>
        <div className="warehouse-product-form">
          <section className="warehouse-form-section">
            <div className="warehouse-form-section-heading"><span>01</span><div><h3>Dati generali</h3><p>Identificazione e classificazione del prodotto</p></div></div>
            <div className="form-grid">
              <label>Nome prodotto *<input name="name" value={form.name || form.description} onChange={update} placeholder="Es. Piatti compostabili" required autoFocus /></label>
              <label>Codice prodotto *<input name="code" value={form.code} onChange={update} placeholder="ART-001" required /></label>
              <label>Categoria<input name="category" value={form.category} onChange={update} placeholder="Es. Consumabili" /></label>
              <label>Fornitore<select name="supplierId" value={form.supplierId} onChange={update}><option value="">Seleziona fornitore</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.company}</option>)}</select></label>
              <label>Unità di misura<select name="unit" value={form.unit} onChange={update}><option value="pz">Pezzi (pz)</option><option value="kg">Chilogrammi (kg)</option><option value="lt">Litri (Lt)</option><option value="mt">Metri (mt)</option><option value="conf">Confezioni</option><option value="scatola">Scatole</option><option value="servizio">Servizi</option></select></label>
            </div>
          </section>
          <section className="warehouse-form-section warehouse-product-image-section">
            <div className="warehouse-form-section-heading"><span>02</span><div><h3>Immagine</h3><p>Foto principale visibile nella scheda e nell’elenco</p></div></div>
            <ProductImageUploader image={form.image} onChange={(image) => setForm({ ...form, image })} />
          </section>
          <section className="warehouse-form-section">
            <div className="warehouse-form-section-heading"><span>03</span><div><h3>Acquisto</h3><p>Costo attuale e storico economico</p></div></div>
            <div className="form-grid">
              <label>Costo acquisto (€) *<input name="price" type="number" min="0" step="0.01" value={form.price} onChange={update} placeholder="0,00" required /></label>
              <label>Ultimo costo (€)<input name="lastCost" type="number" min="0" step="0.01" value={form.lastCost ?? ''} onChange={update} placeholder="Non disponibile" /></label>
            </div>
          </section>
          <section className="warehouse-form-section">
            <div className="warehouse-form-section-heading"><span>04</span><div><h3>Magazzino</h3><p>Quantità disponibile e soglie di attenzione</p></div></div>
            <div className="warehouse-stock-edit-summary">
              <div><span>Giacenza</span><strong>{quantity} {form.unit || 'pz'}</strong><small>Calcolata da carichi e scarichi</small></div>
              <div className={`warehouse-stock-indicator ${quantity <= Number(form.alarmMin || 0) ? 'alarm' : quantity <= Number(form.attentionMin || 0) ? 'attention' : 'regular'}`}>
                <PackageCheck size={18} /><span>Stato scorte</span><strong>{quantity <= Number(form.alarmMin || 0) ? 'Sotto soglia' : quantity <= Number(form.attentionMin || 0) ? 'Scorta bassa' : 'Scorta regolare'}</strong>
              </div>
            </div>
            <div className="form-grid">
              <label>Giacenza minima<input name="alarmMin" type="number" min="0" value={form.alarmMin} onChange={update} placeholder="Es. 5" /></label>
              <label>Soglia attenzione<input name="attentionMin" type="number" min="0" value={form.attentionMin} onChange={update} placeholder="Es. 10" /></label>
              <label className="warehouse-portioned-toggle"><span><input name="portioned" type="checkbox" checked={Boolean(form.portioned)} onChange={(event) => setForm({ ...form, portioned: event.target.checked })} /> Scarico a porzioni</span><small>Consente quantità decimali dalla scheda Assistente Sala.</small></label>
              {form.portioned && <label>Passo di scarico<input name="unloadStep" type="number" min="0.01" step="0.01" value={form.unloadStep || '0.5'} onChange={update} placeholder="0,50" /><small>Ogni + o - modifica la quantità di questo valore.</small></label>}
            </div>
          </section>
          <section className="warehouse-form-section">
            <div className="warehouse-form-section-heading"><span>05</span><div><h3>Informazioni aggiuntive</h3><p>Descrizione e note operative</p></div></div>
            <div className="form-grid">
              <label className="full-width">Descrizione<input name="description" value={form.description} onChange={update} placeholder="Descrizione completa del prodotto" /></label>
              <label className="full-width">Note<textarea name="notes" value={form.notes} onChange={update} rows="3" placeholder="Note tecniche o informative..." /></label>
            </div>
          </section>
        </div>
        {!suppliers.length && <p className="form-notice">Prima di collegare un fornitore, crea la sua anagrafica nella sezione Fornitori.</p>}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Annulla</button>
          <button type="submit" className="primary-button">{product ? 'Salva modifiche' : 'Aggiungi prodotto'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Products({ products, setProducts, suppliers, quantities }) {
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const supplierName = (id) => suppliers.find((supplier) => supplier.id === id)?.company || 'Non assegnato';
  const categories = [...new Set(products.map((product) => String(product.category || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const visible = products.filter((product) => {
    const matchesSearch = `${product.code} ${product.name} ${product.description} ${product.category} ${supplierName(product.supplierId)}`.toLowerCase().includes(search.toLowerCase());
    return matchesSearch
      && (!categoryFilter || product.category === categoryFilter)
      && (!supplierFilter || product.supplierId === supplierFilter);
  });

  const save = (form) => {
    const normalized = {
      ...form,
      name: String(form.name || form.description || '').trim(),
      description: String(form.description || form.name || '').trim(),
      category: String(form.category || '').trim(),
      price: Number(form.price),
      lastCost: form.lastCost === '' || form.lastCost == null ? null : Number(form.lastCost),
      attentionMin: Number(form.attentionMin || 0),
      alarmMin: Number(form.alarmMin || 0),
      portioned: Boolean(form.portioned),
      unloadStep: Boolean(form.portioned) ? Math.max(0.01, Number(form.unloadStep || 0.5)) : 1,
      image: form.image || null,
    };
    if (normalized.alarmMin > normalized.attentionMin) {
      window.alert('La soglia di allarme non può essere superiore alla soglia di attenzione.');
      return;
    }
    if (products.some((product) => product.code.trim().toLowerCase() === form.code.trim().toLowerCase() && product.id !== editing?.id)) {
      window.alert('Esiste già un prodotto con questo codice.');
      return;
    }
    setProducts((items) => editing
      ? items.map((item) => {
          if (item.id !== editing.id) return item;
          const history = item.priceHistory ?? [];
          return {
            ...normalized,
            id: item.id,
            lastCost: Number(item.price) !== normalized.price ? Number(item.price) : normalized.lastCost,
            priceHistory: Number(item.price) !== normalized.price
              ? [...history, { price: Number(item.price), changedAt: new Date().toISOString() }]
              : history,
          };
        })
      : [...items, { ...normalized, id: randomUUID(), priceHistory: [] }]);
    setModal(false);
    setEditing(null);
  };

  const remove = (product) => {
    if (window.confirm(`Eliminare la scheda ${product.code}? La giacenza collegata verrà rimossa.`)) {
      setProducts((items) => items.filter((item) => item.id !== product.id));
    }
  };

  return (
    <section className="warehouse-folder">
      <div className="warehouse-section-heading">
        <div><span className="warehouse-section-icon product"><Package size={21} /></span><div><h2>Schede prodotto</h2><p>{products.length} articoli in anagrafica</p></div></div>
        <button className="primary-button" onClick={() => { setEditing(null); setModal(true); }}><Plus size={17} /> Nuovo prodotto</button>
      </div>
      <div className="warehouse-product-toolbar">
        <div className="warehouse-search prominent"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca prodotto, codice, categoria o fornitore..." aria-label="Cerca prodotti" /></div>
        <div className="warehouse-filter-group">
          <Filter size={15} />
          <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filtra per categoria"><option value="">Tutte le categorie</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</select>
          <select value={supplierFilter} onChange={(event) => setSupplierFilter(event.target.value)} aria-label="Filtra per fornitore"><option value="">Tutti i fornitori</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.company}</option>)}</select>
        </div>
      </div>
      <div className="products-grid">
        {visible.map((product) => {
          const quantity = quantities[product.id] || 0;
          const stockState = quantity <= Number(product.alarmMin || 0)
            ? { className: 'alarm', label: 'Sotto soglia' }
            : quantity <= Number(product.attentionMin || 0)
              ? { className: 'attention', label: 'Scorta bassa' }
              : { className: 'regular', label: 'Scorta regolare' };
          return (
            <article className={`product-card stock-${stockState.className}`} key={product.id}>
              <ProductThumbnail image={product.image} code={product.code} />
              <div className="product-card-body">
                <div className="product-card-top"><span>{product.code}</span><div className="row-actions"><button onClick={() => { setEditing(product); setModal(true); }} aria-label={`Modifica ${product.code}`}><Edit3 size={14} /></button><button className="danger" onClick={() => remove(product)} aria-label={`Elimina ${product.code}`}><Trash2 size={14} /></button></div></div>
                <h3>{product.name || product.description}</h3>
                <p>{supplierName(product.supplierId)}</p>
                {product.category && <span className="warehouse-category-badge">{product.category}</span>}
                <div className="product-card-stock">
                  <div><span>Giacenza</span><strong>{quantity} {product.unit || 'pz'}</strong></div>
                  <span className={`warehouse-stock-badge ${stockState.className}`}><i />{stockState.label}</span>
                </div>
                <div className="product-price"><strong>{money(product.price)}</strong><span>costo acquisto</span></div>
              </div>
            </article>
          );
        })}
      </div>
      {!visible.length && <div className="warehouse-empty"><Package size={27} /><strong>{products.length ? 'Nessun prodotto trovato' : 'Nessuna scheda prodotto'}</strong><p>Crea il primo prodotto per gestire carichi, scarichi e giacenze.</p></div>}
      {modal && <ProductModal product={editing} suppliers={suppliers} quantity={editing ? quantities[editing.id] || 0 : 0} onClose={() => { setModal(false); setEditing(null); }} onSave={save} />}
    </section>
  );
}

function MovementModal({ products, quantities, onClose, onSave }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ productId: '', type: 'load', quantity: '', date: today, notes: '' });
  const update = (event) => setForm({ ...form, [event.target.name]: event.target.value });
  const maxUnload = quantities[form.productId] ?? 0;

  return (
    <Modal title="Nuovo movimento" eyebrow="CARICO E SCARICO" onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (form.type === 'unload' && Number(form.quantity) > maxUnload) {
          window.alert(`Giacenza insufficiente. Disponibili: ${maxUnload}`);
          return;
        }
        onSave({ ...form, quantity: Number(form.quantity) });
      }}>
        <div className="movement-type">
          <button type="button" className={form.type === 'load' ? 'active load' : ''} onClick={() => setForm({ ...form, type: 'load' })}><ArrowDownToLine size={18} /> Carico</button>
          <button type="button" className={form.type === 'unload' ? 'active unload' : ''} onClick={() => setForm({ ...form, type: 'unload' })}><ArrowUpFromLine size={18} /> Scarico</button>
        </div>
        <div className="form-grid">
          <label className="full-width">Prodotto *<select name="productId" value={form.productId} onChange={update} required><option value="">Seleziona codice prodotto</option>{products.map((product) => <option key={product.id} value={product.id}>{product.code} · {product.description}</option>)}</select></label>
          <label>Quantità *<input name="quantity" type="number" min="0.01" step={products.find((product) => product.id === form.productId)?.unloadStep || 1} value={form.quantity} onChange={update} required /></label>
          <label>Data *<input name="date" type="date" value={form.date} onChange={update} required /></label>
          <label className="full-width">Note<textarea name="notes" value={form.notes} onChange={update} rows="3" placeholder="Riferimento ordine, DDT o motivo..." /></label>
        </div>
        {form.type === 'unload' && form.productId && <p className="form-notice">Giacenza attualmente disponibile: <strong>{maxUnload}</strong></p>}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Annulla</button>
          <button type="submit" className="primary-button" disabled={!products.length}>Registra movimento</button>
        </div>
      </form>
    </Modal>
  );
}

function Movements({ movements, setMovements, products, quantities }) {
  const [modal, setModal] = useState(false);
  const [filter, setFilter] = useState('');
  const productById = (id) => products.find((product) => product.id === id);
  const sorted = [...movements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const visible = sorted.filter((movement) => {
    const product = productById(movement.productId);
    return `${product?.code} ${product?.description}`.toLowerCase().includes(filter.toLowerCase());
  });

  const save = (movement) => {
    setMovements((items) => [...items, { ...movement, id: randomUUID(), createdAt: new Date().toISOString() }]);
    setModal(false);
  };

  return (
    <section className="warehouse-folder">
      <div className="warehouse-section-heading">
        <div><span className="warehouse-section-icon movement"><ArrowLeftRight size={21} /></span><div><h2>Carico e scarico</h2><p>{movements.length} movimenti registrati</p></div></div>
        <button className="primary-button" onClick={() => setModal(true)} disabled={!products.length}><Plus size={17} /> Nuovo movimento</button>
      </div>
      <div className="warehouse-search"><Search size={16} /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Cerca movimento per prodotto..." /></div>
      <div className="movements-table-wrap">
        <table className="movements-table">
          <thead><tr><th>Data</th><th>Prodotto</th><th>Movimento</th><th>Quantità</th><th>Note</th></tr></thead>
          <tbody>{visible.map((movement) => {
            const product = productById(movement.productId);
            return <tr key={movement.id}><td>{new Date(`${movement.date}T12:00:00`).toLocaleDateString('it-IT')}</td><td><strong>{product?.code || 'Prodotto eliminato'}</strong><small>{product?.description}</small></td><td><span className={`movement-pill ${movement.type}`}>{movement.type === 'load' ? 'Carico' : 'Scarico'}</span></td><td className={movement.type === 'load' ? 'positive' : 'negative'}>{movement.type === 'load' ? '+' : '-'}{movement.quantity}</td><td>{movement.notes || '—'}</td></tr>;
          })}</tbody>
        </table>
        {!visible.length && <div className="warehouse-empty"><ArrowLeftRight size={27} /><strong>{movements.length ? 'Nessun movimento trovato' : 'Nessun movimento registrato'}</strong><p>Inserisci un carico o uno scarico per aggiornare automaticamente la giacenza.</p></div>}
      </div>
      {modal && <MovementModal products={products} quantities={quantities} onClose={() => setModal(false)} onSave={save} />}
    </section>
  );
}

function Stock({ products, quantities }) {
  const totalValue = products.reduce((total, product) => total + (quantities[product.id] || 0) * product.price, 0);
  const lowStock = products.filter((product) => (quantities[product.id] || 0) <= Number(product.attentionMin || 0)).length;

  return (
    <section className="warehouse-folder">
      <div className="stock-summary warehouse-stock-overview">
        <div><Boxes size={19} /><span>Valore giacenza</span><strong>{money(totalValue)}</strong></div>
        <div><PackageCheck size={19} /><span>Prodotti in anagrafica</span><strong>{products.length}</strong></div>
        <div><Package size={19} /><span>Scorte da controllare</span><strong className={lowStock ? 'negative' : ''}>{lowStock}</strong></div>
      </div>
      <div className="stock-table-wrap">
        <table className="stock-table">
          <thead><tr><th>Prodotto</th><th>Fornitore</th><th>Giacenza</th><th>Stato scorte</th><th>Costo unitario</th><th>Valore giacenza</th></tr></thead>
          <tbody>{products.map((product) => {
            const quantity = quantities[product.id] || 0;
            const rowClass = quantity <= Number(product.alarmMin)
              ? 'alarm'
              : quantity <= Number(product.attentionMin)
                ? 'attention'
                : 'regular';
            const stateLabel = rowClass === 'alarm' ? 'Sotto soglia' : rowClass === 'attention' ? 'Scorta bassa' : 'Scorta regolare';
            return <tr key={product.id} className={rowClass}>
              <td><div className="warehouse-table-product"><ProductThumbnail image={product.image} code={product.code} /><span><strong>{product.code}</strong><small>{product.name || product.description}</small></span></div></td>
              <td>{product.supplierName || '—'}</td>
              <td><strong>{quantity} {product.unit || 'pz'}</strong></td>
              <td><span className={`warehouse-stock-badge ${rowClass}`}><i />{stateLabel}</span></td>
              <td>{money(product.price)}</td>
              <td><strong>{money(quantity * product.price)}</strong></td>
            </tr>;
          })}</tbody>
        </table>
        {!products.length && <div className="warehouse-empty"><Boxes size={27} /><strong>Giacenza non disponibile</strong><p>Aggiungi prodotti e movimenti per vedere quantità e valori di magazzino.</p></div>}
      </div>
    </section>
  );
}

const tabs = [
  { id: 'suppliers', label: 'Fornitori', icon: Building2 },
  { id: 'products', label: 'Schede prodotto', icon: Package },
  { id: 'movements', label: 'Carico / Scarico', icon: ArrowLeftRight },
  { id: 'stock', label: 'Giacenza', icon: Boxes },
];

function Warehouse() {
  const [active, setActive] = useState('suppliers');
  const [suppliers, setSuppliers] = useState(() => readStorage(STORAGE.suppliers));
  const [products, setProducts] = useState(() => readStorage(STORAGE.products));
  const [movements, setMovements] = useState(() => readStorage(STORAGE.movements));

  useEffect(() => localStorage.setItem(STORAGE.suppliers, JSON.stringify(suppliers)), [suppliers]);
  useEffect(() => {
    localStorage.setItem(STORAGE.products, JSON.stringify(products));
    setMovements((items) => items.filter((movement) => products.some((product) => product.id === movement.productId)));
  }, [products]);
  useEffect(() => localStorage.setItem(STORAGE.movements, JSON.stringify(movements)), [movements]);

  const quantities = useMemo(() => movements.reduce((result, movement) => {
    const quantity = Number(movement.quantity);
    result[movement.productId] = (result[movement.productId] || 0) + (movement.type === 'load' ? quantity : -quantity);
    return result;
  }, {}), [movements]);

  const productsWithSupplier = products.map((product) => ({
    ...product,
    supplierName: suppliers.find((supplier) => supplier.id === product.supplierId)?.company,
  }));

  return (
    <div className="warehouse-page section-page">
      <div className="partyhouse-heading warehouse-heading">
        <div className="section-hero-icon"><WarehouseIcon size={30} /></div>
        <div><p className="eyebrow">GESTIONE INVENTARIO</p><h1>Magazzino</h1><p>Prodotti, fornitori, movimenti e giacenze sempre sotto controllo.</p></div>
      </div>
      <div className="warehouse-tabs section-tabs" role="tablist" aria-label="Sezioni magazzino">
        {tabs.map(({ id, label, icon: Icon }) => <button role="tab" aria-selected={active === id} key={id} className={active === id ? 'active' : ''} onClick={() => setActive(id)}><Icon size={17} />{label}</button>)}
      </div>
      <div className="warehouse-content">
        {active === 'suppliers' && <Suppliers suppliers={suppliers} setSuppliers={setSuppliers} products={products} />}
        {active === 'products' && <Products products={products} setProducts={setProducts} suppliers={suppliers} quantities={quantities} />}
        {active === 'movements' && <Movements movements={movements} setMovements={setMovements} products={products} quantities={quantities} />}
        {active === 'stock' && <Stock products={productsWithSupplier} quantities={quantities} />}
      </div>
    </div>
  );
}

export default Warehouse;
import { randomUUID } from '../../uuid';
