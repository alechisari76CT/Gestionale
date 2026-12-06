import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, CheckCircle2, CircleX, Eye, Plus, Save, Settings2, Trash2, X } from 'lucide-react';

const STORAGE_KEY = 'configurable-production-rules-preview';
const PROCESSES = [
  { id: 'cut-shaped', name: 'Taglio Sagomato', machines: [{ name: 'Laser Grande', status: 'available' }, { name: 'Laser Piccolo', status: 'maintenance' }, { name: 'Plotter Taglio', status: 'available' }] },
  { id: 'print-uv', name: 'Stampa UV', machines: [{ name: 'UV Mimaki', status: 'maintenance' }, { name: 'UV Roland', status: 'available' }] },
  { id: 'print-pvc', name: 'Stampa PVC', machines: [{ name: 'UV Roland', status: 'available' }, { name: 'Stampante Sublimatica', status: 'available' }] },
  { id: 'cut-pvc', name: 'Taglio PVC', machines: [{ name: 'Plotter Taglio', status: 'available' }, { name: 'Cutter', status: 'out_of_service' }] },
  { id: 'apply-pvc', name: 'Applicazione PVC', machines: [{ name: 'Postazione Manuale', status: 'available' }] },
  { id: 'assemble', name: 'Assemblaggio', machines: [{ name: 'Postazione Assemblaggio A', status: 'available' }, { name: 'Postazione Assemblaggio B', status: 'maintenance' }] },
  { id: 'engrave', name: 'Incisione', machines: [{ name: 'Laser Grande', status: 'available' }, { name: 'Laser Piccolo', status: 'available' }] },
];
const PROCESS_BY_ID = Object.fromEntries(PROCESSES.map((process) => [process.id, process]));
const findProcess = (entry) => PROCESS_BY_ID[entry?.processId || entry?.id || entry] || PROCESSES.find((process) => process.name === entry?.name);
const normalizeProcess = (entry) => {
  const definition = findProcess(entry);
  return {
    processId: typeof entry === 'object' ? (entry.processId || definition?.id || entry.id) : definition?.id || entry,
    name: typeof entry === 'object' ? (entry.name || definition?.name || entry.id) : definition?.name || entry,
    required: typeof entry === 'object' ? entry.required !== false : true,
    setupMinutes: Number(typeof entry === 'object' ? entry.setupMinutes || 0 : 0),
    unitMinutes: Number(typeof entry === 'object' ? entry.unitMinutes || 0 : 0),
    minimumMinutes: Number(typeof entry === 'object' ? entry.minimumMinutes || 0 : 0),
    setupCost: Number(typeof entry === 'object' ? entry.setupCost || 0 : 0),
    unitCost: Number(typeof entry === 'object' ? entry.unitCost || 0 : 0),
    machineHourCost: Number(typeof entry === 'object' ? entry.machineHourCost || 0 : 0),
  };
};
const DEFAULT_RULES = [
  {
    id: 'calamite-specchiato-uv',
    product: 'Calamite',
    shape: 'Sagomata',
    material: 'Specchiato',
    technique: 'UV',
    processes: ['cut-shaped', 'print-uv', 'assemble'].map((id) => normalizeProcess(id)),
  },
  {
    id: 'calamite-specchiato-pvc',
    product: 'Calamite',
    shape: 'Sagomata',
    material: 'Specchiato',
    technique: 'PVC Adesivo',
    processes: ['cut-shaped', 'print-pvc', 'cut-pvc', 'apply-pvc', 'assemble'].map((id) => normalizeProcess(id)),
  },
];

const normalizeRules = (items) => (items?.length ? items : cloneDefaults()).map((rule) => ({
  ...rule,
  processes: (rule.processes || []).map(normalizeProcess),
}));
const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_RULES));
const processState = (process) => {
  const available = process.machines.filter((machine) => machine.status === 'available');
  return { available: available.length > 0, availableMachines: available, alternatives: process.machines.filter((machine) => machine.status !== 'available') };
};
const ruleState = (rule) => {
  const processes = rule.processes.map((entry) => {
    const process = findProcess(entry) || { name: entry.name, machines: [] };
    return { ...process, ...processState(process) };
  });
  return { available: processes.length > 0 && processes.every((process) => process.available), processes };
};

export default function ProductionRulesPreview({ initialRules, onChange }) {
  const [rules, setRulesState] = useState(() => normalizeRules(initialRules));
  const [selectedId, setSelectedId] = useState(() => rules[0]?.id || '');
  const [processToAdd, setProcessToAdd] = useState('');
  const [message, setMessage] = useState('');
  const selected = rules.find((rule) => rule.id === selectedId) || rules[0];
  const generated = useMemo(() => selected ? ruleState(selected) : { available: false, processes: [] }, [selected]);
  const setRules = (update) => setRulesState((current) => {
    const next = typeof update === 'function' ? update(current) : update;
    onChange?.(next);
    return next;
  });
  useEffect(() => { if (initialRules) setRulesState(normalizeRules(initialRules)); }, [initialRules]);

  const updateSelected = (changes) => setRules((items) => items.map((item) => item.id === selected.id ? { ...item, ...changes } : item));
  const addRule = () => {
    const rule = {
      id: randomUUID(),
      product: 'Calamite',
      shape: 'Rotonda',
      material: 'Plexiglass',
      technique: 'UV',
      processes: ['cut-shaped', 'print-uv', 'assemble'].map((id) => normalizeProcess(id)),
    };
    setRules((items) => [...items, rule]);
    setSelectedId(rule.id);
  };
  const removeRule = (id) => {
    const next = rules.filter((rule) => rule.id !== id);
    setRules(next);
    if (selectedId === id) setSelectedId(next[0]?.id || '');
  };
  const move = (index, delta) => {
    const next = [...selected.processes];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    updateSelected({ processes: next });
  };
  const addProcess = () => {
    if (!processToAdd || selected.processes.some((entry) => entry.processId === processToAdd)) return;
    updateSelected({ processes: [...selected.processes, normalizeProcess(processToAdd)] });
    setProcessToAdd('');
  };
  const save = () => {
    onChange?.(rules);
    setMessage('Regole aggiornate. Usa Salva famiglia per renderle persistenti.');
  };

  return <div className="production-rules-preview">
    <div className="production-rules-header"><div><p className="eyebrow">PREVIEW ISOLATA</p><h2>Regole Produttive</h2><span>Prodotto + Forma + Materiale + Tecnica → sequenza lavorazioni</span></div><span><Eye size={14} /> Nessuna produzione reale</span><button type="button" className="primary-button" onClick={save}><Save size={16} /> Salva preview</button></div>
    <div className="production-rules-layout">
      <section className="production-rules-list">
        <div className="production-rules-list-heading"><strong>Regole definite</strong><button type="button" className="secondary-button" onClick={addRule}><Plus size={15} /> Nuova regola</button></div>
        {rules.map((rule) => {
          const state = ruleState(rule);
          return <button type="button" className={selected?.id === rule.id ? 'active' : ''} key={rule.id} onClick={() => setSelectedId(rule.id)}>
            <span><strong>{rule.product}</strong><small>{rule.shape} · {rule.material} · {rule.technique}</small></span>
            <b className={state.available ? 'available' : ''}>{state.available ? 'Disponibile' : 'Bloccata'}</b>
          </button>;
        })}
        {!rules.length && <p>Nessuna regola definita.</p>}
      </section>

      <section className="production-rule-editor">
        {!selected && <div className="warehouse-empty"><Settings2 size={28} /><strong>Nessuna regola selezionata</strong></div>}
        {selected && <>
          <div className="production-rule-fields form-grid">
            <label>Prodotto<input value={selected.product} onChange={(event) => updateSelected({ product: event.target.value })} /></label>
            <label>Forma<input value={selected.shape} onChange={(event) => updateSelected({ shape: event.target.value })} /></label>
            <label>Materiale<input value={selected.material} onChange={(event) => updateSelected({ material: event.target.value })} /></label>
            <label>Tecnica<input value={selected.technique} onChange={(event) => updateSelected({ technique: event.target.value })} /></label>
          </div>
          <div className="production-rule-sequence">
            <div className="configurable-product-section-heading"><div><p className="eyebrow">SEQUENZA</p><h3>Lavorazioni generate</h3></div><span>{selected.processes.length} fasi</span></div>
            {selected.processes.map((entry, index) => {
              const process = findProcess(entry);
              const state = processState(process);
              return <article key={`${entry.processId}-${index}`} className={state.available ? 'available' : 'blocked'}>
                <span className="production-rule-order">{index + 1}</span>
                <div><strong>{process.name}</strong><small>{state.available ? `Macchine: ${state.availableMachines.map((machine) => machine.name).join(', ')}` : 'Nessuna macchina disponibile'}</small><div className="production-rule-machine-list">{process.machines.map((machine) => <span key={machine.name} className={machine.status}><i />{machine.name}</span>)}</div></div>
                <div className="production-rule-actions"><button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Sposta su ${process.name}`}><ArrowDown size={14} className="rotate-180" /></button><button type="button" disabled={index === selected.processes.length - 1} onClick={() => move(index, 1)} aria-label={`Sposta giù ${process.name}`}><ArrowDown size={14} /></button><button type="button" className="danger" onClick={() => updateSelected({ processes: selected.processes.filter((_, itemIndex) => itemIndex !== index) })} aria-label={`Rimuovi ${process.name}`}><Trash2 size={14} /></button></div>
              </article>;
            })}
            <div className="production-rule-add"><select value={processToAdd} onChange={(event) => setProcessToAdd(event.target.value)}><option value="">Aggiungi lavorazione...</option>{PROCESSES.filter((process) => !selected.processes.some((entry) => entry.processId === process.id)).map((process) => <option key={process.id} value={process.id}>{process.name}</option>)}</select><button type="button" className="primary-button" disabled={!processToAdd} onClick={addProcess}><Plus size={15} /> Aggiungi</button></div>
          </div>
          <div className={`production-rule-availability ${generated.available ? 'available' : 'blocked'}`}>
            {generated.available ? <CheckCircle2 size={22} /> : <CircleX size={22} />}<div><strong>{generated.available ? 'CONFIGURAZIONE DISPONIBILE' : 'CONFIGURAZIONE NON DISPONIBILE'}</strong><span>{generated.available ? 'Ogni lavorazione obbligatoria dispone di almeno una macchina disponibile.' : 'Una o più lavorazioni obbligatorie non hanno macchine disponibili.'}</span></div>
          </div>
          <div className="production-rule-delete"><button type="button" className="secondary-button danger" onClick={() => removeRule(selected.id)}><Trash2 size={15} /> Elimina regola</button></div>
        </>}
      </section>
    </div>
    {message && <div className="settings-user-message" role="status">{message}</div>}
  </div>;
}
import { randomUUID } from '../../uuid';
