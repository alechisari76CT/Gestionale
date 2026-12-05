import { useEffect, useState } from 'react';
import { Building2, Clock3, Copy, Edit3, KeyRound, MessageCircle, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { api } from '../api';

const DAYS = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const TYPES = [
  ['shop', 'Negozio'],
  ['event_venue', 'Sala feste / Eventi'],
  ['wedding_planner', 'Wedding planner'],
  ['other', 'Altro'],
];
const empty = () => ({
  businessName: '', contactSurname: '', contactFirstName: '', taxId: '',
  address: '', locality: '', postalCode: '', whatsapp: '', email: '',
  electronicInvoice: false, uniqueCode: '', businessType: 'shop',
  hasFixedHours: null,
  openingHours: DAYS.map((day) => ({ day, closed: day === 'Domenica', morningOpen: '', morningClose: '', afternoonOpen: '', afternoonClose: '' })),
});

function ClientModal({ client, onClose, onSaved }) {
  const [form, setForm] = useState(client ? { ...empty(), ...client, openingHours: client.openingHours?.length ? client.openingHours : empty().openingHours } : empty());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const change = (changes) => { setDirty(true); setForm((current) => ({ ...current, ...changes })); };
  const close = () => {
    if (dirty && !window.confirm('Chiudere senza salvare le modifiche del cliente B2B?')) return;
    onClose();
  };
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const updateDay = (index, changes) => change({
    openingHours: form.openingHours.map((day, dayIndex) => dayIndex === index ? { ...day, ...changes } : day),
  });
  const save = async (event) => {
    event.preventDefault();
    if (client && !window.confirm(`Confermare le modifiche a "${form.businessName}"?`)) return;
    setSaving(true);
    setError('');
    try {
      const result = await api(client ? `/api/b2b/clients/${client.id}` : '/api/b2b/clients', {
        method: client ? 'PATCH' : 'POST',
        body: JSON.stringify(form),
      });
      onSaved(result.client);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
    <section className="client-modal b2b-client-modal" role="dialog" aria-modal="true">
      <div className="modal-heading"><div><p className="eyebrow">CLIENTI B2B</p><h2>{client ? 'Modifica cliente' : 'Nuovo cliente B2B'}</h2></div><button type="button" className="icon-button" onClick={close}><X size={18} /></button></div>
      <form onSubmit={save}>
        <div className="b2b-client-section"><div className="settings-section-title"><div><span><Building2 size={20} /></span><div><p className="eyebrow">ANAGRAFICA</p><h2>Dati attività</h2></div></div></div>
          <div className="form-grid b2b-client-form">
            <label className="full-width">Ragione sociale *<input value={form.businessName} onChange={(event) => change({ businessName: event.target.value })} required autoFocus /></label>
            <label>Cognome referente *<input value={form.contactSurname} onChange={(event) => change({ contactSurname: event.target.value })} required /></label>
            <label>Nome referente *<input value={form.contactFirstName} onChange={(event) => change({ contactFirstName: event.target.value })} required /></label>
            <label>Partita IVA / Codice fiscale *<input value={form.taxId} onChange={(event) => change({ taxId: event.target.value.toUpperCase() })} required /></label>
            <label>Tipo attività *<select value={form.businessType} onChange={(event) => change({ businessType: event.target.value, hasFixedHours: event.target.value === 'shop' ? null : form.hasFixedHours })}>{TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="full-width">Indirizzo *<input value={form.address} onChange={(event) => change({ address: event.target.value })} required /></label>
            <label>Località *<input value={form.locality} onChange={(event) => change({ locality: event.target.value })} required /></label>
            <label>CAP *<input value={form.postalCode} onChange={(event) => change({ postalCode: event.target.value.replace(/\D/g, '').slice(0, 5) })} inputMode="numeric" maxLength="5" required /></label>
            <label>WhatsApp<input value={form.whatsapp} onChange={(event) => change({ whatsapp: event.target.value })} /></label>
            <label>Email<input type="email" value={form.email} onChange={(event) => change({ email: event.target.value })} /></label>
            <label className="form-checkbox full-width"><input type="checkbox" checked={form.electronicInvoice} onChange={(event) => change({ electronicInvoice: event.target.checked, uniqueCode: event.target.checked ? form.uniqueCode : '' })} /><span><strong>Fattura elettronica</strong><small>Richiede il codice univoco.</small></span></label>
            {form.electronicInvoice && <label className="full-width">Codice univoco *<input value={form.uniqueCode} onChange={(event) => change({ uniqueCode: event.target.value.toUpperCase() })} required /></label>}
          </div>
        </div>
        {form.businessType !== 'shop' && <div className="b2b-client-section">
          <div className="settings-section-title"><div><span><Clock3 size={20} /></span><div><p className="eyebrow">CONSEGNE</p><h2>Disponibilità del locale</h2></div></div></div>
          <div className="b2b-fixed-hours-question">
            <label><input type="radio" name="fixed-hours" checked={form.hasFixedHours === true} onChange={() => change({ hasFixedHours: true })} /> Ha orari fissi di apertura/chiusura</label>
            <label><input type="radio" name="fixed-hours" checked={form.hasFixedHours === false} onChange={() => change({ hasFixedHours: false })} /> Apre solo durante gli eventi</label>
          </div>
          {form.hasFixedHours === false && <div className="form-notice">Senza orari fissi, la consegna verrà segnalata come non prevista secondo le impostazioni.</div>}
          {form.hasFixedHours === true && <div className="b2b-opening-hours">
            <div><strong>Giorno</strong><strong>Mattina</strong><strong>Pomeriggio</strong><strong>Chiuso</strong></div>
            {form.openingHours.map((day, index) => <div key={day.day}>
              <strong>{day.day}</strong>
              <label><input type="time" disabled={day.closed} value={day.morningOpen} onChange={(event) => updateDay(index, { morningOpen: event.target.value })} /><i>—</i><input type="time" disabled={day.closed} value={day.morningClose} onChange={(event) => updateDay(index, { morningClose: event.target.value })} /></label>
              <label><input type="time" disabled={day.closed} value={day.afternoonOpen} onChange={(event) => updateDay(index, { afternoonOpen: event.target.value })} /><i>—</i><input type="time" disabled={day.closed} value={day.afternoonClose} onChange={(event) => updateDay(index, { afternoonClose: event.target.value })} /></label>
              <label className="form-checkbox"><input type="checkbox" checked={day.closed} onChange={(event) => updateDay(index, { closed: event.target.checked })} /><span>Chiuso</span></label>
            </div>)}
          </div>}
        </div>}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={close}>Annulla</button><button className="primary-button" disabled={saving}>{saving ? 'Salvataggio...' : 'Salva cliente'}</button></div>
      </form>
    </section>
  </div>;
}

function CredentialModal({ client, onClose, onSaved }) {
  const [username, setUsername] = useState(client.credential?.username || '');
  const [password, setPassword] = useState('');
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const generate = async () => {
    if (client.credential && !window.confirm(`Resettare le credenziali di "${client.businessName}"?\nLa password precedente non funzionerà più.`)) return;
    setSaving(true);
    setError('');
    try {
      const data = await api(`/api/b2b/clients/${client.id}/credentials`, {
        method: 'POST',
        body: JSON.stringify({ username: username || undefined, password: password || undefined }),
      });
      setResult(data);
      setUsername(data.credential.username);
      setPassword(data.password);
      onSaved();
    } catch (generateError) {
      setError(generateError.message);
    } finally {
      setSaving(false);
    }
  };
  const toggleActive = async () => {
    const next = !client.credential.active;
    if (!window.confirm(`${next ? 'Attivare' : 'Disattivare'} l’accesso di "${client.businessName}"?`)) return;
    try {
      await api(`/api/b2b/clients/${client.id}/credentials`, {
        method: 'PATCH',
        body: JSON.stringify({ active: next }),
      });
      onSaved();
    } catch (updateError) {
      setError(updateError.message);
    }
  };
  const message = `Accesso portale PartyHouse Eventi\nCliente: ${client.businessName}\nUtente: ${result?.credential.username || username}\nPassword provvisoria: ${password}\nAl primo accesso ti verrà richiesto di cambiare la password.`;
  const copy = async () => {
    await navigator.clipboard.writeText(message);
    setError('Credenziali copiate.');
  };
  return <div className="modal-backdrop"><section className="client-modal b2b-credential-modal" role="dialog" aria-modal="true">
    <div className="modal-heading"><div><p className="eyebrow">ACCESSO PORTALE B2B</p><h2>{client.businessName}</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={18} /></button></div>
    <div className="b2b-credential-status">
      <span className={client.credential?.active ? 'active' : ''}>{client.credential ? client.credential.active ? 'ACCESSO ATTIVO' : 'ACCESSO DISATTIVATO' : 'CREDENZIALI NON CREATE'}</span>
      {client.credential?.lastLoginAt && <small>Ultimo accesso: {new Date(client.credential.lastLoginAt).toLocaleString('it-IT')}</small>}
    </div>
    <div className="form-grid">
      <label>Nome utente<input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="generato dalla ragione sociale" /></label>
      <label>Password nuova<input value={password} onChange={(event) => setPassword(event.target.value)} placeholder="vuoto = generazione automatica" /></label>
    </div>
    {result && <div className="b2b-password-result"><strong>Password provvisoria da inviare</strong><code>{password}</code><small>Viene mostrata solo ora. Nel database è salvato esclusivamente l’hash.</small></div>}
    <div className="b2b-credential-actions">
      <button type="button" className="primary-button" disabled={saving} onClick={generate}><RefreshCw size={15} /> {client.credential ? 'Resetta password' : 'Crea credenziali'}</button>
      {client.credential && <button type="button" className="secondary-button" onClick={toggleActive}>{client.credential.active ? 'Disattiva accesso' : 'Attiva accesso'}</button>}
      {password && <><button type="button" className="secondary-button" onClick={copy}><Copy size={15} /> Copia</button><a className="secondary-button" href={`https://wa.me/${String(client.whatsapp || '').replace(/\D/g, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><MessageCircle size={15} /> Invia WhatsApp</a></>}
    </div>
    {error && <div className="form-error">{error}</div>}
    <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Chiudi</button></div>
  </section></div>;
}

export default function B2BClients() {
  const [clients, setClients] = useState([]);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [credentials, setCredentials] = useState(null);
  const [message, setMessage] = useState('');
  const load = async (value = search) => {
    try {
      const result = await api(`/api/b2b/clients?search=${encodeURIComponent(value)}`);
      setClients(result.clients || []);
    } catch (error) {
      setMessage(error.message);
    }
  };
  useEffect(() => { load(); }, []);
  const remove = async (client) => {
    if (!window.confirm(`Eliminare il cliente B2B "${client.businessName}"?`)) return;
    try {
      await api(`/api/b2b/clients/${client.id}`, { method: 'DELETE' });
      setClients((items) => items.filter((item) => item.id !== client.id));
    } catch (error) {
      setMessage(error.message);
    }
  };
  return <div className="b2b-clients-page">
    <div className="partyhouse-heading warehouse-heading"><div className="section-hero-icon"><Building2 size={28} /></div><div><p className="eyebrow">ANAGRAFICA COMMERCIALE</p><h1>Clienti B2B</h1><p>Clienti condivisi tra Laboratorio e Mascotte.</p></div><button type="button" className="primary-button" onClick={() => setEditing({})}><Plus size={16} /> Nuovo cliente</button></div>
    <section className="warehouse-folder">
      <div className="warehouse-product-toolbar"><div className="warehouse-search prominent"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && load()} placeholder="Cerca ragione sociale, referente o P.IVA..." /></div><button type="button" className="secondary-button" onClick={() => load()}>Cerca</button></div>
      {!clients.length && <div className="warehouse-empty"><Building2 size={28} /><strong>Nessun cliente B2B</strong><p>Aggiungi il primo negozio, sala eventi o wedding planner.</p></div>}
      {!!clients.length && <div className="clients-table-wrap"><table className="clients-table"><thead><tr><th>Ragione sociale</th><th>Referente</th><th>Località</th><th>Attività</th><th>Consegna</th><th>Accesso</th><th>Azioni</th></tr></thead><tbody>{clients.map((client) => <tr key={client.id}><td><strong>{client.businessName}</strong><small>{client.taxId}</small></td><td>{client.contactSurname} {client.contactFirstName}<small>{client.whatsapp || client.email || '—'}</small></td><td>{client.locality}<small>{client.postalCode}</small></td><td>{TYPES.find(([id]) => id === client.businessType)?.[1]}</td><td><span className={`b2b-delivery-state ${client.deliveryEligible ? 'eligible' : ''}`}>{client.deliveryEligible ? 'Disponibile' : client.deliveryMessage || 'Da verificare'}</span></td><td>{client.credential ? <span className={`b2b-access-state ${client.credential.active ? 'active' : ''}`}>{client.credential.username}<small>{client.credential.active ? 'Attivo' : 'Disattivato'}</small></span> : <span className="muted">Non creato</span>}</td><td><div className="row-actions"><button type="button" title="Gestisci credenziali" onClick={() => setCredentials(client)}><KeyRound size={14} /></button><button type="button" onClick={() => setEditing(client)}><Edit3 size={14} /></button><button type="button" className="danger" onClick={() => remove(client)}><Trash2 size={14} /></button></div></td></tr>)}</tbody></table></div>}
    </section>
    {message && <div className="settings-user-message" role="status">{message}</div>}
    {editing && <ClientModal client={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={(client) => { setEditing(null); load(); setMessage(client.deliveryMessage || 'Cliente salvato.'); }} />}
    {credentials && <CredentialModal client={credentials} onClose={() => setCredentials(null)} onSaved={() => load().then(() => setCredentials((current) => current ? { ...(clients.find((item) => item.id === current.id) || current) } : null))} />}
  </div>;
}
