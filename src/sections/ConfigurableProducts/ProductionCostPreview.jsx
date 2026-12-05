import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock3, Coins, Eye, RotateCcw, Save, Settings2 } from 'lucide-react';

const STORAGE_KEY = 'configurable-production-costs-preview';
const DEFAULT_STEPS = [
  {
    id: 'cut-shaped',
    name: 'Taglio Sagomato',
    machine: 'Plotter Taglio',
    alternative: 'Laser Grande',
    available: true,
    setupMinutes: 5,
    unitMinutes: 0.2,
    setupCost: 1.5,
    unitCost: 0.05,
    machineCost: 0.35,
  },
  {
    id: 'print-pvc',
    name: 'Stampa PVC',
    machine: 'UV Roland',
    alternative: 'Stampante Sublimatica',
    available: true,
    setupMinutes: 8,
    unitMinutes: 0.35,
    setupCost: 3,
    unitCost: 0.12,
    machineCost: 0.8,
  },
  {
    id: 'cut-pvc',
    name: 'Taglio PVC',
    machine: 'Plotter Taglio',
    alternative: 'Cutter',
    available: true,
    setupMinutes: 3,
    unitMinutes: 0.15,
    setupCost: 1,
    unitCost: 0.04,
    machineCost: 0.25,
  },
  {
    id: 'apply-pvc',
    name: 'Applicazione PVC',
    machine: 'Postazione Manuale',
    alternative: '',
    available: true,
    setupMinutes: 2,
    unitMinutes: 0.5,
    setupCost: 0.5,
    unitCost: 0.25,
    machineCost: 0,
  },
  {
    id: 'assemble',
    name: 'Assemblaggio',
    machine: 'Postazione Assemblaggio A',
    alternative: 'Postazione Assemblaggio B',
    available: true,
    setupMinutes: 2,
    unitMinutes: 0.3,
    setupCost: 0.5,
    unitCost: 0.1,
    machineCost: 0,
  },
];

const money = (value) => Number(value || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const formatMinutes = (minutes) => {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round((minutes - hours * 60) * 100) / 100;
  return hours ? `${hours} h ${rest.toLocaleString('it-IT')} min` : `${rest.toLocaleString('it-IT')} min`;
};
const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_STEPS));

export default function ProductionCostPreview({ initialRules, costComponents = [], onCostComponentsChange, onChange }) {
  const [quantity, setQuantity] = useState(100);
  const selectedRule = initialRules?.find((rule) => rule.technique === 'PVC Adesivo') || initialRules?.[0];
  const [steps, setSteps] = useState(() => selectedRule?.processes?.length
    ? selectedRule.processes.map((process, index) => ({
        ...cloneDefaults()[index % cloneDefaults().length],
        ...process,
        id: process.processId || process.id,
        name: process.name,
      }))
    : cloneDefaults());
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!selectedRule?.processes) return;
    setSteps(selectedRule.processes.map((process, index) => ({
      ...cloneDefaults()[index % cloneDefaults().length],
      ...process,
      id: process.processId || process.id,
      name: process.name,
    })));
  }, [selectedRule]);
  const computed = useMemo(() => steps.map((step) => {
    const totalMinutes = Math.max(
      Number(step.minimumMinutes || 0),
      Number(step.setupMinutes || 0) + Number(step.unitMinutes || 0) * quantity,
    );
    const totalCost = Number(step.setupCost || 0)
      + Number(step.unitCost || 0) * quantity
      + Number(step.machineCost || 0) * (totalMinutes / 60);
    return { ...step, totalMinutes, totalCost, unitTotal: quantity > 0 ? totalCost / quantity : 0 };
  }), [steps, quantity]);
  const totals = useMemo(() => ({
    minutes: computed.reduce((sum, step) => sum + step.totalMinutes, 0),
    cost: computed.reduce((sum, step) => sum + step.totalCost, 0),
    setup: computed.reduce((sum, step) => sum + Number(step.setupCost || 0), 0),
    pieces: computed.reduce((sum, step) => sum + Number(step.unitCost || 0) * quantity, 0),
  }), [computed, quantity]);
  const selectedMaterial = selectedRule?.material || 'Specchiato';
  const applicableCostComponents = costComponents.filter((item) =>
    item.componentType === 'accessory' || item.componentType === 'extra' || item.label === selectedMaterial,
  );
  const materialCost = applicableCostComponents.reduce((sum, item) => sum + Number(item.quantityPerProduct || 0) * Number(item.unitCost || 0) * quantity, 0);

  const update = (id, field, value) => {
    setSteps((items) => {
      const next = items.map((item) => item.id === id ? { ...item, [field]: Number(value || 0) } : item);
      onChange?.(initialRules?.map((rule) => rule.id !== selectedRule?.id ? rule : {
        ...rule,
        processes: rule.processes.map((process) => process.processId === id || process.id === id
          ? { ...process, [field]: Number(value || 0) }
          : process),
      }) || []);
      return next;
    });
    setSaved(false);
  };
  const save = () => {
    onChange?.(initialRules || []);
    setSaved(true);
  };
  const reset = () => {
    sessionStorage.removeItem(STORAGE_KEY);
    setSteps(cloneDefaults());
    setQuantity(100);
    setSaved(false);
  };

  return <div className="production-cost-preview">
    <div className="production-cost-header">
      <div><p className="eyebrow">PREVIEW ISOLATA</p><h2>Tempi e Costi Produzione</h2><span>Calamita · Sagomata · Specchiato · PVC Adesivo</span></div>
      <span><Eye size={14} /> Nessuna produzione reale</span>
      <label>Quantità<input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value || 1)))} /></label>
      <button type="button" className="secondary-button" onClick={reset}><RotateCcw size={15} /> Ripristina</button>
      <button type="button" className="primary-button" onClick={save}><Save size={16} /> Salva preview</button>
    </div>

    <section className="production-cost-totals">
      <div><Clock3 size={22} /><span>Tempo totale</span><strong>{formatMinutes(totals.minutes)}</strong><small>{quantity} pezzi</small></div>
      <div><Coins size={22} /><span>Costo complessivo</span><strong>{money(totals.cost + materialCost)}</strong><small>{money(quantity ? (totals.cost + materialCost) / quantity : 0)} per pezzo</small></div>
      <div><Settings2 size={22} /><span>Fasi disponibili</span><strong>{computed.filter((step) => step.available).length} / {computed.length}</strong><small>macchine utilizzabili</small></div>
    </section>

    <section className="production-cost-breakdown warehouse-folder">
      <div className="warehouse-section-heading"><div><span className="warehouse-section-icon movement"><Clock3 size={20} /></span><div><h2>Distinta lavorazioni</h2><p>Tempo e costo calcolati per quantità e macchinario assegnato</p></div></div></div>
      <div className="production-cost-table-wrap">
        <table>
          <thead><tr><th>Fase</th><th>Setup</th><th>Per pezzo</th><th>Costi</th><th>Macchina</th><th>Tempo totale</th><th>Costo totale</th></tr></thead>
          <tbody>{computed.map((step, index) => <tr key={step.id}>
            <td><span className="production-step-number">{index + 1}</span><strong>{step.name}</strong></td>
            <td><div className="production-time-inputs"><label><input type="number" min="0" step="0.1" value={step.setupMinutes} onChange={(event) => update(step.id, 'setupMinutes', event.target.value)} /><small>setup</small></label><label><input type="number" min="0" step="0.1" value={step.minimumMinutes || 0} onChange={(event) => update(step.id, 'minimumMinutes', event.target.value)} /><small>minimo</small></label></div></td>
            <td><label><input type="number" min="0" step="0.01" value={step.unitMinutes} onChange={(event) => update(step.id, 'unitMinutes', event.target.value)} /><small>min/pz</small></label></td>
            <td><div className="production-inline-costs"><label><span>Setup</span><input type="number" min="0" step="0.01" value={step.setupCost} onChange={(event) => update(step.id, 'setupCost', event.target.value)} /></label><label><span>Pezzo</span><input type="number" min="0" step="0.01" value={step.unitCost} onChange={(event) => update(step.id, 'unitCost', event.target.value)} /></label><label><span>Macchina €/h</span><input type="number" min="0" step="0.01" value={step.machineCost} onChange={(event) => update(step.id, 'machineCost', event.target.value)} /></label></div></td>
            <td><div className="production-machine-choice"><span className="available"><CheckCircle2 size={13} />{step.machine}</span>{step.alternative && <small>Alternativa: {step.alternative}</small>}</div></td>
            <td><strong>{formatMinutes(step.totalMinutes)}</strong></td>
            <td><strong>{money(step.totalCost)}</strong><small>{money(step.unitTotal)} / pz</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="production-cost-summary-bar"><span>Setup {money(totals.setup)}</span><span>Produzione pezzi {money(totals.pieces)}</span><strong>Totale configurazione {money(totals.cost)}</strong></div>
    </section>
    <section className="production-material-costs warehouse-folder">
      <div className="warehouse-section-heading"><div><span className="warehouse-section-icon product"><Coins size={20} /></span><div><h2>Materiali e accessori</h2><p>Costo interno componenti per configurazione</p></div></div></div>
      <div className="production-material-cost-list">{costComponents.map((item, index) => <article key={`${item.componentType}-${item.label}`} className={applicableCostComponents.includes(item) ? 'applicable' : 'inactive'}>
        <span><b>{item.componentType === 'material' ? 'Materiale' : item.componentType === 'accessory' ? 'Accessorio' : 'Extra'}</b><strong>{item.label}</strong></span>
        <label>Quantità/pz<input type="number" min="0" step="0.01" value={item.quantityPerProduct} onChange={(event) => onCostComponentsChange?.(costComponents.map((entry, itemIndex) => itemIndex === index ? { ...entry, quantityPerProduct: Number(event.target.value || 0) } : entry))} /></label>
        <label>Costo unitario €<input type="number" min="0" step="0.01" value={item.unitCost} onChange={(event) => onCostComponentsChange?.(costComponents.map((entry, itemIndex) => itemIndex === index ? { ...entry, unitCost: Number(event.target.value || 0) } : entry))} /></label>
        <strong>{applicableCostComponents.includes(item) ? money(item.quantityPerProduct * item.unitCost * quantity) : 'Non applicato'}</strong>
      </article>)}</div>
      <div className="production-cost-summary-bar"><span>{quantity} pezzi</span><strong>Costo materiali/accessori {money(materialCost)}</strong></div>
    </section>
    {saved && <div className="settings-user-message" role="status">Parametri salvati nella sessione preview.</div>}
  </div>;
}
