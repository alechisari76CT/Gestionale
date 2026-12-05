import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Edit3, Plus, Search, Settings2, ShieldCheck, Wrench, X } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../auth';

const STATUS = [
  { id: 'available', label: 'Disponibile', usable: true },
  { id: 'maintenance', label: 'In manutenzione', usable: false },
  { id: 'out_of_service', label: 'Fuori servizio', usable: false },
  { id: 'decommissioned', label: 'Dismesso', usable: false },
  { id: 'reserved', label: 'Prenotato', usable: true },
  { id: 'test', label: 'Test', usable: false },
];
const statusById = (id) => STATUS.find((item) => item.id === id) || STATUS[0];
const emptyMachine = {
  code: '', name: '', categoryId: '', brand: '', model: '',
  serialNumber: '', purchaseDate: '', status: 'available', notes: '', active: true,
  processes: [], supportedMaterials: [],
};

function MachineModal({ machine, categories, processes, materials, onClose, onSaved }) {
  const [form, setForm] = useState(machine ? { ...emptyMachine, ...machine } : emptyMachine);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [processDraft, setProcessDraft] = useState('');
  const [materialDraft, setMaterialDraft] = useState('');
  const [processOptions, setProcessOptions] = useState(processes);
  const [materialOptions, setMaterialOptions] = useState(materials);
  const [categoryOptions, setCategoryOptions] = useState(categories);
  const [categoryDraft, setCategoryDraft] = useState('');
  const [resourceSaving, setResourceSaving] = useState(false);
  const update = (event) => { setDirty(true); setForm({ ...form, [event.target.name]: event.target.value }); };
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const requestClose = () => {
    if (dirty && !window.confirm('Chiudere senza salvare le modifiche al macchinario?')) return;
    onClose();
  };
  const toggleProcess = (processId) => { setDirty(true); setForm((current) => ({
    ...current,
    processes: (current.processes || []).some((item) => item.processId === processId || item.id === processId)
      ? current.processes.filter((item) => (item.processId || item.id) !== processId)
      : [...(current.processes || []), { processId, priority: current.processes.length + 1, preferred: current.processes.length === 0 }],
  })); };
  const toggleMaterial = (materialId) => { setDirty(true); setForm((current) => ({
    ...current,
    supportedMaterials: current.supportedMaterials?.includes(materialId)
      ? current.supportedMaterials.filter((id) => id !== materialId)
      : [...(current.supportedMaterials || []), materialId],
  })); };
  const addProcess = async () => {
    const name = processDraft.trim();
    if (!name) return;
    setResourceSaving(true);
    setError('');
    try {
      const { process } = await api('/api/laboratory/processes', { method: 'POST', body: JSON.stringify({ name }) });
      setProcessOptions((items) => items.some((item) => item.id === process.id) ? items : [...items, process].sort((a, b) => a.name.localeCompare(b.name, 'it')));
      setForm((current) => ({ ...current, processes: [...(current.processes || []).filter((item) => (item.processId || item.id) !== process.id), { processId: process.id, priority: current.processes.length + 1, preferred: current.processes.length === 0 }] }));
      setDirty(true);
      setProcessDraft('');
    } catch (addError) {
      setError(addError.message);
    } finally {
      setResourceSaving(false);
    }
  };
  const addMaterial = async () => {
    const name = materialDraft.trim();
    if (!name) return;
    setResourceSaving(true);
    setError('');
    try {
      const { material } = await api('/api/laboratory/materials', { method: 'POST', body: JSON.stringify({ name }) });
      setMaterialOptions((items) => items.some((item) => item.id === material.id) ? items : [...items, material].sort((a, b) => a.name.localeCompare(b.name, 'it')));
      setForm((current) => ({ ...current, supportedMaterials: [...new Set([...(current.supportedMaterials || []), material.id])] }));
      setDirty(true);
      setMaterialDraft('');
    } catch (addError) {
      setError(addError.message);
    } finally {
      setResourceSaving(false);
    }
  };
  const addCategory = async () => {
    const name = categoryDraft.trim();
    if (!name) return;
    setResourceSaving(true);
    setError('');
    try {
      const { category } = await api('/api/laboratory/machine-categories', { method: 'POST', body: JSON.stringify({ name }) });
      setCategoryOptions((items) => [...items, category].sort((a, b) => a.name.localeCompare(b.name, 'it')));
      setForm((current) => ({ ...current, categoryId: category.id }));
      setDirty(true);
      setCategoryDraft('');
    } catch (addError) {
      setError(addError.message);
    } finally {
      setResourceSaving(false);
    }
  };
  const save = async (event) => {
    event.preventDefault();
    if (machine && !window.confirm(`Confermare le modifiche al macchinario "${machine.name}"?`)) return;
    setSaving(true);
    setError('');
    try {
      const result = await api(machine ? `/api/laboratory/machines/${machine.id}` : '/api/laboratory/machines', {
        method: machine ? 'PATCH' : 'POST',
        body: JSON.stringify(form),
      });
      await api(`/api/laboratory/machines/${result.machine.id}/processes`, {
        method: 'PUT',
        body: JSON.stringify({
          assignments: (form.processes || []).map((item, index) => ({
            processId: item.processId || item.id,
            priority: Number(item.priority || index + 1),
            preferred: Boolean(item.preferred),
          })),
        }),
      });
      onSaved(result.machine);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={requestClose}>
    <section className="client-modal laboratory-machine-modal movement-modal" role="dialog" aria-modal="true" aria-labelledby="machine-modal-title" onMouseDown={(event) => event.stopPropagation()}>
      <header className="movement-modal-header"><div><p className="eyebrow">LABORATORIO · MACCHINARI</p><h2 id="machine-modal-title">{machine ? 'Modifica macchinario' : 'Nuovo macchinario'}</h2><span>Capacità produttiva e stato operativo</span></div><button type="button" className="icon-button" onClick={requestClose}><X size={19} /></button></header>
      <form onSubmit={save}>
        <div className="movement-modal-body">
          <div className="component-form-grid">
            <label>Codice *<input name="code" value={form.code} onChange={update} required autoFocus /></label>
            <label>Nome *<input name="name" value={form.name} onChange={update} required /></label>
            <label>Categoria macchina *<select name="categoryId" value={form.categoryId} onChange={update} required><option value="">Seleziona categoria</option>{categoryOptions.filter((item) => item.active || item.id === form.categoryId).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <div className="machine-category-quick-add"><input value={categoryDraft} onChange={(event) => setCategoryDraft(event.target.value)} placeholder="Nuova categoria" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCategory(); } }} /><button type="button" className="secondary-button" onClick={addCategory} disabled={!categoryDraft.trim() || resourceSaving}><Plus size={14} /> Crea</button></div>
            <label>Stato *<select name="status" value={form.status} onChange={update}>{STATUS.map((status) => <option key={status.id} value={status.id}>{status.label}</option>)}</select></label>
            <label>Marca<input name="brand" value={form.brand} onChange={update} /></label>
            <label>Modello<input name="model" value={form.model} onChange={update} /></label>
            <label>Numero seriale<input name="serialNumber" value={form.serialNumber} onChange={update} /></label>
            <label>Data acquisto<input name="purchaseDate" type="date" value={form.purchaseDate ? String(form.purchaseDate).slice(0, 10) : ''} onChange={update} /></label>
            <label className="full-width">Note<textarea name="notes" rows="4" value={form.notes} onChange={update} /></label>
          </div>
          <div className="machine-capability-editor">
            <section><div><h3>Lavorazioni eseguibili</h3><span>{form.processes?.length || 0}</span></div>
              <div className="machine-capability-options">{processOptions.map((process) => {
                const selected = form.processes?.find((item) => (item.processId || item.id) === process.id);
                return <label key={process.id}><input type="checkbox" checked={Boolean(selected)} onChange={() => toggleProcess(process.id)} /><span>{process.name}</span>{selected && <input type="radio" name="machine-preferred-process" checked={Boolean(selected.preferred)} onChange={() => setForm((current) => ({ ...current, processes: current.processes.map((item) => ({ ...item, preferred: (item.processId || item.id) === process.id })) }))} title="Lavorazione prevalente" />}</label>;
              })}</div>
              <div className="machine-resource-add"><input value={processDraft} onChange={(event) => setProcessDraft(event.target.value)} placeholder="Nuova lavorazione" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addProcess(); } }} /><button type="button" className="secondary-button" onClick={addProcess} disabled={!processDraft.trim() || resourceSaving}><Plus size={14} /> {resourceSaving ? 'Aggiunta...' : 'Aggiungi'} </button></div>
            </section>
            <section><div><h3>Materiali lavorabili</h3><span>{form.supportedMaterials?.length || 0}</span></div>
              <div className="machine-capability-options">{materialOptions.filter((material) => material.active).map((material) => <label key={material.id}><input type="checkbox" checked={form.supportedMaterials?.includes(material.id)} onChange={() => toggleMaterial(material.id)} /><span>{material.name}</span></label>)}</div>
              <div className="machine-resource-add"><input value={materialDraft} onChange={(event) => setMaterialDraft(event.target.value)} placeholder="Nuovo materiale" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addMaterial(); } }} /><button type="button" className="secondary-button" onClick={addMaterial} disabled={!materialDraft.trim() || resourceSaving}><Plus size={14} /> {resourceSaving ? 'Aggiunta...' : 'Aggiungi'}</button></div>
            </section>
          </div>
          <div className={`machine-availability-note ${statusById(form.status).usable ? 'available' : ''}`}><ShieldCheck size={18} /><span><strong>{statusById(form.status).label}</strong>{statusById(form.status).usable ? 'La macchina è candidata all’uso futuro quando la lavorazione la richiede.' : 'La macchina non rende disponibile una lavorazione finché resta in questo stato.'}</span></div>
          {error && <div className="form-error" role="alert">{error}</div>}
        </div>
        <footer className="movement-modal-footer"><span className="movement-footer-state">Nessuna giacenza o movimento legacy coinvolto</span><div><button type="button" className="secondary-button" onClick={requestClose}>Annulla</button><button className="primary-button" disabled={saving}>{saving ? 'Salvataggio...' : machine ? 'Salva modifiche' : 'Crea macchinario'}</button></div></footer>
      </form>
    </section>
  </div>;
}

function CategoryModal({ categories, onClose, onChanged }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const add = async (event) => {
    event.preventDefault();
    try {
      await onChanged(name);
      setName('');
      setError('');
    } catch (saveError) {
      setError(saveError.message);
    }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
    <section className="client-modal laboratory-category-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
      <div className="modal-heading"><div><p className="eyebrow">CATEGORIE CONFIGURABILI</p><h2>Categorie macchinario</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={18} /></button></div>
      <form onSubmit={add}><div className="laboratory-category-add"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nuova categoria..." required /><button className="primary-button"><Plus size={16} /> Aggiungi</button></div></form>
      <div className="laboratory-category-list">{categories.map((category) => <div key={category.id}><span>{category.name}</span><b className={category.active ? 'active' : ''}>{category.active ? 'Attiva' : 'Disattiva'}</b></div>)}</div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Chiudi</button></div>
    </section>
  </div>;
}

function ProcessLinksModal({ machine, processes, onClose, onSaved }) {
  const [selected, setSelected] = useState(machine.processes || []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const toggle = (process) => setSelected((items) => {
    const exists = items.find((item) => item.processId === process.id);
    if (exists) return items.filter((item) => item.processId !== process.id);
    return [...items, { processId: process.id, processName: process.name, priority: items.length + 1, preferred: items.length === 0 }];
  });
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api(`/api/laboratory/machines/${machine.id}/processes`, {
        method: 'PUT',
        body: JSON.stringify({
          assignments: selected.map((item) => ({
            processId: item.processId,
            priority: Number(item.priority || 0),
            preferred: Boolean(item.preferred),
          })),
        }),
      });
      onSaved();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
    <section className="client-modal laboratory-process-link-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
      <div className="modal-heading"><div><p className="eyebrow">COMPATIBILITÀ</p><h2>{machine.name} · Lavorazioni</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={18} /></button></div>
      {!processes.length && <p className="form-notice">Nessuna lavorazione disponibile.</p>}
      <div className="laboratory-process-list">{processes.map((process) => {
        const item = selected.find((entry) => entry.processId === process.id);
        return <article key={process.id}>
          <label><input type="checkbox" checked={Boolean(item)} onChange={() => toggle(process)} /><span><strong>{process.name}</strong><small>{process.code}</small></span></label>
          {item && <div><label>Priorità<input type="number" min="0" value={item.priority} onChange={(event) => setSelected((items) => items.map((entry) => entry.processId === process.id ? { ...entry, priority: Number(event.target.value) } : entry))} /></label><label className="machine-preferred-toggle"><input type="radio" name="preferred-process-machine" checked={item.preferred} onChange={() => setSelected((items) => items.map((entry) => ({ ...entry, preferred: entry.processId === process.id })))} /> Preferita</label></div>}
        </article>;
      })}</div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Annulla</button><button type="button" className="primary-button" disabled={saving} onClick={save}>{saving ? 'Salvataggio...' : 'Salva relazioni'}</button></div>
    </section>
  </div>;
}

export default function Machines() {
  const { profile } = useAuth();
  const [machines, setMachines] = useState([]);
  const [categories, setCategories] = useState([]);
  const [processes, setProcesses] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [linking, setLinking] = useState(null);
  const [message, setMessage] = useState('');
  const load = async () => {
    try {
      const [machineData, categoryData, processData, materialData] = await Promise.all([
        api('/api/laboratory/machines'),
        api('/api/laboratory/machine-categories'),
        api('/api/laboratory/processes'),
        api('/api/laboratory/materials'),
      ]);
      setMachines(machineData.machines || []);
      setCategories(categoryData.categories || []);
      setProcesses(processData.processes || []);
      setMaterials(materialData.materials || []);
    } catch (error) {
      setMessage(error.message);
    }
  };
  useEffect(() => { if (profile?.role === 'admin') load(); }, [profile?.role]);
  const visible = useMemo(() => machines.filter((machine) =>
    (!statusFilter || machine.status === statusFilter)
    && `${machine.code} ${machine.name} ${machine.brand} ${machine.model} ${machine.category}`.toLocaleLowerCase('it').includes(search.toLocaleLowerCase('it'))
    && (machine.status !== 'test' || profile?.role === 'admin')),
  [machines, search, statusFilter, profile?.role]);

  if (profile?.role !== 'admin') return <section className="settings-card"><div className="warehouse-empty"><ShieldCheck size={28} /><strong>Accesso riservato</strong><p>I macchinari sono gestiti dagli amministratori.</p></div></section>;

  return <section className="warehouse-folder laboratory-machines-card">
    <div className="warehouse-section-heading"><div><span className="warehouse-section-icon movement"><Settings2 size={21} /></span><div><h2>Macchinari</h2><p>{machines.length} macchinari · disponibilità produttiva futura</p></div></div><div className="laboratory-machine-heading-actions"><button type="button" className="secondary-button" onClick={() => setCategoryOpen(true)}>Categorie</button><button type="button" className="primary-button" onClick={() => { setEditing(null); setModalOpen(true); }}><Plus size={16} /> Nuovo macchinario</button></div></div>
    <div className="warehouse-product-toolbar">
      <div className="warehouse-search prominent"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca codice, macchina, marca o modello..." /></div>
      <div className="warehouse-filter-group"><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">Tutti gli stati</option>{STATUS.map((status) => <option key={status.id} value={status.id}>{status.label}</option>)}</select></div>
    </div>
    {!visible.length && <div className="warehouse-empty"><Wrench size={28} /><strong>Nessun macchinario</strong><p>Crea il primo macchinario e collegalo alle lavorazioni del Catalogo.</p></div>}
    <div className="laboratory-machine-grid">{visible.map((machine) => {
      const status = statusById(machine.status);
      return <article key={machine.id} className={`machine-status-${machine.status}`}>
        <div className="laboratory-machine-top"><span className={`machine-status-badge ${machine.status}`}>{status.label}</span><button type="button" className="icon-button" onClick={() => { setEditing(machine); setModalOpen(true); }} aria-label={`Modifica ${machine.name}`}><Edit3 size={15} /></button></div>
        <strong>{machine.name}</strong><small>{machine.code} · {machine.category}</small>
        <div className="laboratory-machine-meta"><span><b>Marca</b>{machine.brand || '—'}</span><span><b>Modello</b>{machine.model || '—'}</span><span><b>Seriale</b>{machine.serialNumber || '—'}</span></div>
        <div className="laboratory-machine-processes"><span>Lavorazioni compatibili</span>{machine.processes?.length ? machine.processes.map((process) => <div key={process.id}><CheckCircle2 size={13} /><strong>{process.processName}</strong>{process.preferred && <small>Preferita</small>}</div>) : <p>Nessuna lavorazione collegata</p>}</div>
        <div className="laboratory-machine-materials"><span>Materiali lavorabili</span><div>{machine.supportedMaterials?.length ? machine.supportedMaterials.map((materialId) => <small key={materialId}>{materials.find((item) => item.id === materialId)?.name || 'Materiale non disponibile'}</small>) : <p>Nessun materiale associato</p>}</div></div>
        <button type="button" className="secondary-button" onClick={() => setLinking(machine)}><Wrench size={14} /> Gestisci lavorazioni</button>
      </article>;
    })}</div>
    {message && <div className="settings-user-message" role="status">{message}</div>}
    {modalOpen && <MachineModal machine={editing} categories={categories} processes={processes} materials={materials} onClose={() => { setModalOpen(false); setEditing(null); }} onSaved={() => { setModalOpen(false); setEditing(null); load(); }} />}
    {categoryOpen && <CategoryModal categories={categories} onClose={() => setCategoryOpen(false)} onChanged={async (name) => { await api('/api/laboratory/machine-categories', { method: 'POST', body: JSON.stringify({ name }) }); await load(); }} />}
    {linking && <ProcessLinksModal machine={linking} processes={processes} onClose={() => setLinking(null)} onSaved={async () => { await load(); setLinking(null); }} />}
  </section>;
}
