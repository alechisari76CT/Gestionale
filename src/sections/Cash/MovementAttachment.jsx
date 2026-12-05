import { File, Paperclip, Upload, X } from 'lucide-react';
import { useState } from 'react';

export default function MovementAttachment({ attachment, onChange, error, disabled, collapsible = false }) {
  const [expanded, setExpanded] = useState(!collapsible);
  const choose = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.type.startsWith('image/')) {
      onChange(null, 'Sono ammessi soltanto PDF o immagini.');
      return;
    }
    if (file.size > 1_500_000) {
      onChange(null, 'L’allegato non può superare 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => onChange(null, 'Impossibile leggere l’allegato.');
    reader.onload = () => onChange({ name: file.name, type: file.type, size: file.size, data: String(reader.result) }, '');
    reader.readAsDataURL(file);
  };
  return <section className="movement-attachment-section">
    <div className="movement-section-heading"><div><span>ALLEGATO</span><strong>Documento del movimento</strong></div>{collapsible ? <button className="movement-section-toggle" type="button" onClick={() => setExpanded((value) => !value)}>{expanded ? 'Nascondi' : attachment ? 'Mostra allegato' : 'Aggiungi'}</button> : <small>PDF o immagine · massimo 1,5 MB</small>}</div>
    {!expanded && !attachment && <span className="movement-attachment-collapsed">Nessun allegato · facoltativo</span>}
    {expanded && <>
    {!attachment ? <label className={`movement-upload-zone${disabled ? ' disabled' : ''}`}><Upload size={20} /><span>Seleziona o trascina un file</span><small>PDF, JPG, PNG</small><input type="file" accept="application/pdf,image/*" onChange={choose} disabled={disabled} /></label>
      : <div className="movement-attachment-preview"><span className="movement-attachment-icon"><File size={20} /></span><div><strong>{attachment.name}</strong><small>{attachment.type || 'Allegato'}{attachment.size ? ` · ${Math.ceil(attachment.size / 1024)} KB` : ''}</small></div><button type="button" className="icon-button" onClick={() => onChange(null, '')} disabled={disabled} aria-label="Rimuovi allegato"><X size={16} /></button></div>}
    </>}
    {error && <small className="movement-field-error">{error}</small>}
  </section>;
}
