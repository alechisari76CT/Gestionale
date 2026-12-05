import { Euro } from 'lucide-react';

export default function MovementAmount({ value, onChange, error, disabled }) {
  return <div className={`movement-amount-panel${error ? ' invalid' : ''}`}>
    <div className="movement-amount-label"><span>Importo movimento</span><small>Valore complessivo in euro</small></div>
    <label className="movement-amount-input">
      <span aria-hidden="true"><Euro size={18} /></span>
      <input data-movement-field="amount" type="number" min="0.01" step="0.01" value={value} onChange={onChange} disabled={disabled} placeholder="0,00" aria-label="Importo movimento" required />
    </label>
    {error && <small className="movement-field-error">{error}</small>}
  </div>;
}
