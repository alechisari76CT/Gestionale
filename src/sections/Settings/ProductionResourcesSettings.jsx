import { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Save, Trash2, Wrench } from 'lucide-react';
import { api } from '../../api';

function ResourceSettingsCard({ title, subtitle, type, items, onCreated, onChange, onSave, onDelete, onToggle }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const add = async () => {
    if (!draft.trim()) return;
    setSaving(true);
    try {
      const result = await api(type === 'process' ? '/api/laboratory/processes' : '/api/laboratory/materials', {
        method: 'POST',
        body: JSON.stringify({ name: draft.trim() }),
      });
      onCreated(type === 'process' ? result.process : result.material);
      setDraft('');
    } finally {
      setSaving(false);
    }
  };
  return <section className="settings-card production-resource-card">
    <div className="settings-section-title">
      <div><span><Wrench size={21} /></span><div><p className="eyebrow">LABORATORIO</p><h2>{title}</h2></div></div>
      <small>{subtitle}</small>
    </div>
    <div className="production-resource-add-row">
      <label>Nome<input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={`${type === 'process' ? 'Nuova lavorazione' : 'Nuovo materiale'}...`} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} /></label>
      <button type="button" className="primary-button" disabled={!draft.trim() || saving} onClick={add}><Plus size={16} /> Aggiungi</button>
    </div>
    <div className="production-resource-items">
      {items.map((item) => <div className={!item.active ? 'inactive' : ''} key={item.id}>
        <label>Nome<input value={item.name} onChange={(event) => onChange(item.id, event.target.value)} /></label>
        <label className="production-resource-active"><input type="checkbox" checked={item.active !== false} onChange={(event) => onToggle(item, event.target.checked)} /><span>Attivo</span></label>
        <div className="production-resource-row-actions">
          <button type="button" className="secondary-button" onClick={() => onSave(item)}><Save size={15} /> Salva</button>
          <button type="button" className="secondary-button danger" onClick={() => onDelete(item)}><Trash2 size={15} /> Elimina</button>
        </div>
      </div>)}
      {!items.length && <div className="clients-empty"><strong>Nessuna voce</strong><p>Aggiungi il primo elemento.</p></div>}
    </div>
  </section>;
}

export default function ProductionResourcesSettings() {
  const [processes, setProcesses] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [dirty, setDirty] = useState(new Set());
  const [message, setMessage] = useState('');
  const load = async () => {
    const [processData, materialData] = await Promise.all([
      api('/api/laboratory/processes'),
      api('/api/laboratory/materials'),
    ]);
    setProcesses(processData.processes || []);
    setMaterials(materialData.materials || []);
  };
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, []);
  useEffect(() => {
    if (!dirty.size) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    const warnNavigation = (event) => {
      if (dirty.size && !window.confirm('Sono presenti modifiche non salvate. Uscire senza salvare?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const tabs = document.querySelector('.settings-tabs');
    tabs?.addEventListener('click', warnNavigation, true);
    return () => tabs?.removeEventListener('click', warnNavigation, true);
  }, [dirty]);
  const updateLocal = (type, id, name, active, immediate = false) => {
    const setter = type === 'process' ? setProcesses : setMaterials;
    setter((items) => items.map((item) => item.id === id ? {
      ...item,
      ...(name !== undefined ? { name } : {}),
      ...(active !== undefined ? { active } : {}),
    } : item));
    if (!immediate) setDirty((ids) => new Set(ids).add(id));
  };
  const updateLocalFromResource = (resource) => {
    const setter = resource.component_type === 'process' ? setProcesses : setMaterials;
    setter((items) => items.map((item) => item.id === resource.id ? { ...item, ...resource } : item));
  };
  const save = async (item, confirmed = false) => {
    if (!confirmed && !window.confirm(`Confermare le modifiche a "${item.name}"?`)) return;
    try {
      const { resource } = await api(`/api/laboratory/resources/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: item.name, active: item.active }),
      });
      updateLocalFromResource(resource);
      setDirty((ids) => {
        const next = new Set(ids);
        next.delete(item.id);
        return next;
      });
      setMessage('Modifica salvata.');
    } catch (error) {
      setMessage(error.message);
    }
  };
  const toggle = async (type, item, active) => {
    if (!window.confirm(`${active ? 'Attivare' : 'Disattivare'} "${item.name}"?`)) return;
    await save({ ...item, active }, true);
  };
  const remove = async (type, item) => {
    if (!window.confirm(`Eliminare definitivamente "${item.name}"?`)) return;
    try {
      await api(`/api/laboratory/resources/${item.id}`, { method: 'DELETE' });
      const setter = type === 'process' ? setProcesses : setMaterials;
      setter((items) => items.filter((entry) => entry.id !== item.id));
      setDirty((ids) => {
        const next = new Set(ids);
        next.delete(item.id);
        return next;
      });
      setMessage('Elemento eliminato.');
    } catch (error) {
      setMessage(error.message);
    }
  };
  const card = (type, title, subtitle, items) => <ResourceSettingsCard
    type={type}
    title={title}
    subtitle={subtitle}
    items={items}
    onCreated={(item) => {
      const setter = type === 'process' ? setProcesses : setMaterials;
      setter((entries) => entries.some((entry) => entry.id === item.id) ? entries : [...entries, item].sort((a, b) => a.name.localeCompare(b.name, 'it')));
      setMessage(`${title}: elemento aggiunto.`);
    }}
    onChange={(id, name, active, immediate) => updateLocal(type, id, name, active, immediate)}
    onSave={save}
    onToggle={(item, active) => toggle(type, item, active)}
    onDelete={(item) => remove(type, item)}
  />;
  return <>
    <div className="production-resource-settings-grid">
      {card('process', 'Lavorazioni', 'Attività produttive condivise con prodotti e macchinari', processes)}
      {card('material', 'Materiali', 'Materiali condivisi con prodotti e macchinari', materials)}
    </div>
    {message && <div className="settings-user-message" role="status"><CheckCircle2 size={15} /> {message}</div>}
  </>;
}
