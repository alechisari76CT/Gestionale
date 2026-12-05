import { useEffect, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';

const TYPES = [
  ['name', 'Nome'], ['text', 'Testo'], ['number', 'Numero'], ['date', 'Data'],
  ['qr', 'QR Code'], ['logo', 'Logo'], ['image', 'Immagine'], ['pdf', 'File PDF'],
  ['svg', 'File SVG'], ['ai', 'File AI'], ['vector', 'File vettoriale'], ['color', 'Colore'],
  ['select', 'Opzione a scelta'],
];
export default function PersonalizationsPreview({ initialFields, onChange }) {
  const [fields, setFields] = useState(initialFields || []);
  useEffect(() => { if (initialFields) setFields(initialFields); }, [initialFields]);
  const update = (index, patch) => setFields((items) => {
    const next = items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item);
    onChange?.(next);
    return next;
  });
  const add = () => {
    const next = [...fields, {
      code: `custom-${fields.length + 1}`,
      label: 'Nuova personalizzazione',
      fieldType: 'text',
      required: false,
      maxLength: 100,
      allowedExtensions: [],
      maxFileBytes: 5 * 1024 * 1024,
      customerVisible: true,
      laboratoryVisible: true,
      options: [],
    }];
    setFields(next);
    onChange?.(next);
  };
  return <section className="personalizations-preview">
    <div className="production-rules-header"><div><p className="eyebrow">PERSONALIZZAZIONI</p><h2>Campi prodotto</h2><span>Definisci i campi richiesti al cliente.</span></div><button type="button" className="primary-button" onClick={add}><Plus size={15} /> Aggiungi campo</button></div>
    {!fields.length && <div className="warehouse-empty"><FileText size={26} /><strong>Nessuna personalizzazione</strong><p>Aggiungi Nome, Età, Testo, Tema o un file cliente.</p></div>}
    <div className="personalization-fields-list">
      {fields.map((field, index) => <article key={`${field.code}-${index}`}>
        <div className="personalization-field-type"><FileText size={18} /><select value={field.fieldType} onChange={(event) => update(index, { fieldType: event.target.value })}>{TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><button type="button" className="icon-button danger" onClick={() => { const next = fields.filter((_, itemIndex) => itemIndex !== index); setFields(next); onChange?.(next); }}><Trash2 size={14} /></button></div>
        <div className="form-grid">
          <label>Codice<input value={field.code} onChange={(event) => update(index, { code: event.target.value })} /></label>
          <label>Etichetta<input value={field.label} onChange={(event) => update(index, { label: event.target.value })} /></label>
          <label>Massimo caratteri<input type="number" min="1" value={field.maxLength || ''} onChange={(event) => update(index, { maxLength: Number(event.target.value) || null })} /></label>
          <label>Dimensione file MB<input type="number" min="1" step="1" value={field.maxFileBytes ? Math.round(field.maxFileBytes / 1024 / 1024) : ''} onChange={(event) => update(index, { maxFileBytes: Number(event.target.value || 0) * 1024 * 1024 || null })} /></label>
          <label className="full-width">Estensioni consentite<input value={(field.allowedExtensions || []).join(', ')} onChange={(event) => update(index, { allowedExtensions: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} placeholder=".pdf, .svg, .ai" /></label>
          {field.fieldType === 'select' && <label className="full-width">Opzioni selezionabili<input value={(field.options || []).join(', ')} onChange={(event) => update(index, { options: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) })} placeholder="Opzione A, Opzione B" /></label>}
          <label className="personalization-option-toggle"><input type="checkbox" checked={field.required} onChange={(event) => update(index, { required: event.target.checked })} /> Obbligatorio</label>
          <label className="personalization-option-toggle"><input type="checkbox" checked={field.customerVisible} onChange={(event) => update(index, { customerVisible: event.target.checked })} /> Visibile cliente</label>
          <label className="personalization-option-toggle"><input type="checkbox" checked={field.laboratoryVisible} onChange={(event) => update(index, { laboratoryVisible: event.target.checked })} /> Visibile laboratorio</label>
        </div>
      </article>)}
    </div>
  </section>;
}
