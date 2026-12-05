import { useEffect, useState } from 'react';
import { MapPin, Plus, Save, Trash2, Truck } from 'lucide-react';
import { api } from '../../api';

export default function DeliverySettings() {
  const [form, setForm] = useState({ allowedPostalCodes: [], unsupportedPostalMessage: '', noFixedHoursMessage: '', homeDeliveryRules: '' });
  const [cap, setCap] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    api('/api/b2b/delivery-settings').then(({ settings }) => setForm(settings)).catch((error) => setMessage(error.message));
  }, []);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const update = (changes) => { setDirty(true); setForm((current) => ({ ...current, ...changes })); };
  const addCap = () => {
    const code = cap.trim();
    if (!code || form.allowedPostalCodes.includes(code)) return;
    update({ allowedPostalCodes: [...form.allowedPostalCodes, code].sort() });
    setCap('');
  };
  const save = async () => {
    if (!window.confirm('Confermare le modifiche alle regole di consegna?')) return;
    setSaving(true);
    try {
      await api('/api/b2b/delivery-settings', { method: 'PUT', body: JSON.stringify(form) });
      setDirty(false);
      setMessage('Regole consegna salvate.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  };
  return <section className="settings-card b2b-delivery-settings">
    <div className="settings-section-title"><div><span><Truck size={21} /></span><div><p className="eyebrow">B2B</p><h2>Consegne</h2></div></div></div>
    <div className="b2b-delivery-settings-body">
      <section><div><MapPin size={19} /><h3>CAP serviti</h3></div><div className="b2b-cap-add"><input value={cap} inputMode="numeric" maxLength="5" placeholder="CAP" onChange={(event) => setCap(event.target.value.replace(/\D/g, ''))} onKeyDown={(event) => event.key === 'Enter' && addCap()} /><button type="button" className="primary-button" disabled={!cap.trim()} onClick={addCap}><Plus size={15} /> Aggiungi</button></div><div className="b2b-cap-list">{form.allowedPostalCodes.map((code) => <span key={code}>{code}<button type="button" onClick={() => update({ allowedPostalCodes: form.allowedPostalCodes.filter((item) => item !== code) })}><Trash2 size={12} /></button></span>)}</div></section>
      <section><h3>Messaggi cliente</h3><label>CAP non servito<textarea rows="3" value={form.unsupportedPostalMessage} onChange={(event) => update({ unsupportedPostalMessage: event.target.value })} /></label><label>Nessun orario fisso<textarea rows="3" value={form.noFixedHoursMessage} onChange={(event) => update({ noFixedHoursMessage: event.target.value })} /></label></section>
      <section><h3>Regole consegna a domicilio</h3><label>Istruzioni<textarea rows="7" value={form.homeDeliveryRules} onChange={(event) => update({ homeDeliveryRules: event.target.value })} placeholder="Fasce, contatti, limiti geografici, accessi, citofono, parcella..." /></label></section>
    </div>
    <div className="settings-save-bar"><span>{dirty ? 'Modifiche non salvate' : message || 'Regole applicate alla creazione dei clienti B2B.'}</span><button type="button" className="primary-button" disabled={saving} onClick={save}><Save size={16} /> Salva consegne</button></div>
  </section>;
}
