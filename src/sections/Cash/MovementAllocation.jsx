import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { MOVEMENT_AREAS, allocationState, effectiveAllocations } from './movementUtils';

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));

export default function MovementAllocation({ draft, setDraft, error, disabled }) {
  const state = allocationState(draft);
  const effective = effectiveAllocations(draft);
  return <section className="movement-allocation-section">
    <div className="movement-section-heading">
      <div><span>RIPARTIZIONE</span><strong>Attribuzione per reparto</strong></div>
      <div className="movement-mode-switch">
        <button type="button" className={draft.allocationMode === 'simple' ? 'active' : ''} onClick={() => setDraft({ ...draft, allocationMode: 'simple' })} disabled={disabled}>Semplice</button>
        <button type="button" className={draft.allocationMode === 'advanced' ? 'active' : ''} onClick={() => setDraft({ ...draft, allocationMode: 'advanced' })} disabled={disabled}>Avanzata</button>
      </div>
    </div>
    {draft.allocationMode === 'simple' ? <div className="movement-simple-allocation">
      <span>Assegnazione automatica</span>
      <strong>{MOVEMENT_AREAS.find((area) => area.id === draft.area)?.label}</strong>
      <b>{money(draft.amount)}</b>
    </div> : <div className="movement-allocation-grid">
      {MOVEMENT_AREAS.map((area) => <label key={area.id}>{area.label}<input type="number" min="0" step="0.01" value={draft.allocations[area.id]} disabled={disabled} onChange={(event) => setDraft({ ...draft, allocations: { ...draft.allocations, [area.id]: event.target.value } })} placeholder="0,00" /></label>)}
    </div>}
    <div className={`movement-allocation-status ${state.status}`} data-movement-field="allocations" tabIndex="-1">
      <span>{state.status === 'valid' ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}{state.status === 'valid' ? 'Ripartizione completa' : state.status === 'incomplete' ? `Mancano ${money(state.difference)}` : `Eccedenza di ${money(Math.abs(state.difference))}`}</span>
      <strong>{money(state.allocated)} / {money(state.amount)}</strong>
    </div>
    {draft.allocationMode === 'advanced' && <div className="movement-allocation-preview">
      {MOVEMENT_AREAS.map((area) => <span key={area.id}><small>{area.label}</small><strong>{money(effective[area.id])}</strong></span>)}
    </div>}
    {error && <small className="movement-field-error">{error}</small>}
  </section>;
}
