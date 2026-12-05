import { MOVEMENT_REGISTERS } from './movementUtils';

export default function MovementFields({ draft, setDraft, errors, disabled, areas }) {
  const advanced = draft.allocationMode === 'advanced';
  return <div className="movement-fields-grid">
    <fieldset className="movement-direction" disabled={disabled}>
      <legend>Tipo movimento</legend>
      <div>
        <button data-movement-field="direction" type="button" className={draft.direction === 'income' ? 'active income' : ''} onClick={() => setDraft({ ...draft, direction: 'income' })}>Entrata</button>
        <button type="button" className={draft.direction === 'expense' ? 'active expense' : ''} onClick={() => setDraft({ ...draft, direction: 'expense' })}>Uscita</button>
      </div>
    </fieldset>
    <label>Data<input data-movement-field="date" type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} disabled={disabled} required />{errors.date && <small className="movement-field-error">{errors.date}</small>}</label>
    <label>Registro<select data-movement-field="register" value={draft.register} onChange={(event) => setDraft({ ...draft, register: event.target.value })} disabled={disabled}>{MOVEMENT_REGISTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>{errors.register && <small className="movement-field-error">{errors.register}</small>}</label>
    {!advanced && <label>Reparto<select value={draft.area} onChange={(event) => setDraft({ ...draft, area: event.target.value })} disabled={disabled}>{areas.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}</select></label>}
  </div>;
}
