import { useEffect, useState } from 'react';
import { Mail, MessageCircle, Plus, Save, ShieldCheck, TestTube2, UserPlus, Users, X } from 'lucide-react';
import { AREA_IDS, FULL_PERMISSIONS, useAuth } from '../../auth';
import { api, configuredApi } from '../../api';

const areaLabels = {
  dashboard: 'Dashboard', partyhouse: 'PartyHouse', laboratorio: 'Laboratorio',
  mascotte: 'Mascotte', warehouse: 'Magazzino', 'external-services': 'Servizi Esterni',
  cash: 'Cassa', tasks: 'Compiti', settings: 'Impostazioni',
};
const actionLabels = { access: 'Accesso', create: 'Crea', edit: 'Modifica', delete: 'Elimina', sensitive: 'Dati sensibili' };
const emptyForm = { username: '', displayName: '', password: '', role: 'user', category: 'standard', email: '', whatsapp: '', isTest: false, permissions: {} };

export default function UsersSettings() {
  const { profile } = useAuth();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [expandedPermissions, setExpandedPermissions] = useState({});
  const [showList, setShowList] = useState(true);

  const load = async () => {
    try {
      const { users: nextUsers } = await api('/api/users');
      setUsers(nextUsers || []);
    } catch (error) {
      setMessage(error.message);
    }
  };
  useEffect(() => { if (profile?.role === 'admin') load(); }, [profile?.role]);

  const updateUser = (id, changes) => setUsers((current) => current.map((item) => item.id === id ? { ...item, ...changes } : item));
  const togglePermission = (user, area, action) => {
    updateUser(user.id, {
      permissions: {
        ...user.permissions,
        [area]: { ...user.permissions?.[area], [action]: !user.permissions?.[area]?.[action] },
      },
    });
  };
  const saveProfile = async (user) => {
    setSaving(true);
    try {
      await api(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: user.display_name,
          role: user.role,
          active: user.active,
          email: user.email,
          whatsapp: user.whatsapp,
          is_test: Boolean(user.is_test),
          permissions: user.role === 'admin' ? FULL_PERMISSIONS : user.permissions,
        }),
      });
      setMessage(`Utente ${user.username} aggiornato.`);
    } catch (error) {
      setMessage(error.message);
    }
    setSaving(false);
  };
  const createUser = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api('/api/users', { method: 'POST', body: JSON.stringify(form) });
      setMessage(`Utente ${form.username} creato. Al primo accesso dovrà cambiare la password.`);
      setForm(emptyForm);
      setModalOpen(false);
      await load();
    } catch (error) {
      setMessage(error.message);
    }
    setSaving(false);
  };

  if (!configuredApi) return <section className="settings-card"><div className="settings-section-title"><div><span><ShieldCheck size={21} /></span><div><p className="eyebrow">BACKEND LOCALE</p><h2>Gestione utenti pronta</h2></div></div></div><p className="form-notice">Backend e database PostgreSQL sono preparati. Per attivare accessi e sincronizzazione imposta VITE_MULTIUSER_ENABLED=true e avvia PostgreSQL e il server Node.js.</p></section>;
  if (profile?.role !== 'admin') return <section className="settings-card"><div className="settings-section-title"><div><span><ShieldCheck size={21} /></span><div><p className="eyebrow">UTENTI</p><h2>Accesso riservato</h2></div></div></div><p className="form-notice">Solo un amministratore può gestire utenti e autorizzazioni.</p></section>;

  return <>
    <section className="settings-card users-settings-card">
      <div className="settings-section-title">
        <div><span><Users size={21} /></span><div><p className="eyebrow">SICUREZZA</p><h2>Utenti e autorizzazioni</h2></div></div>
        <button className="primary-button" type="button" onClick={() => setModalOpen(true)}><Plus size={16} /> Nuovo utente</button>
      </div>
      <div className="supplier-list-toggle user-list-toggle">
        <span>{users.filter((user) => user.active).length} utenti attivi</span>
        <button type="button" className={showList ? 'active' : ''} onClick={() => setShowList(true)}>Mostra</button>
        <button type="button" className={!showList ? 'active' : ''} onClick={() => setShowList(false)}>Nascondi</button>
      </div>
      {showList && <div className="permission-users-list">
        {users.map((user) => <article className="permission-user" key={user.id}>
          <div className="permission-user-summary">
            <div className="avatar">{user.username.slice(0, 2).toUpperCase()}</div>
            <div className="permission-user-identity">
              <strong>{user.display_name}</strong>
              <small>@{user.username} · {user.role === 'admin' ? 'Amministratore' : user.permissions?.category === 'room_assistant' ? 'Assistente Sala' : 'Utente'}{user.is_test ? ' · TEST' : ''}</small>
              <span className={user.active ? 'user-active-badge' : 'user-inactive-badge'}>{user.active ? 'ATTIVO' : 'SOSPESO'}</span>
            </div>
            <div className="permission-user-contacts">
              <span><Mail size={13} /> {user.email || 'Email non inserita'}</span>
              <span><MessageCircle size={13} /> {user.whatsapp || 'WhatsApp non inserito'}</span>
            </div>
            <button className="secondary-button" type="button" onClick={() => setExpandedPermissions((current) => ({ ...current, [user.id]: !current[user.id] }))}>
              {expandedPermissions[user.id] ? 'Nascondi autorizzazioni' : 'Mostra autorizzazioni'}
            </button>
          </div>
          {expandedPermissions[user.id] && <div className="permission-user-editor">
            <div className="permission-user-heading">
              <label>Nome visualizzato<input value={user.display_name} onChange={(event) => updateUser(user.id, { display_name: event.target.value })} /></label>
              <label>Ruolo<select value={user.role} onChange={(event) => updateUser(user.id, { role: event.target.value, permissions: event.target.value === 'admin' ? FULL_PERMISSIONS : { ...user.permissions, category: 'standard' } })}><option value="user">Utente</option><option value="admin">Amministratore</option></select></label>
              {user.role === 'user' && <label>Categoria utente<select value={user.permissions?.category || 'standard'} onChange={(event) => updateUser(user.id, { permissions: { ...user.permissions, category: event.target.value } })}><option value="standard">Standard</option><option value="room_assistant">Assistente Sala</option></select></label>}
              <label>Email<input type="email" value={user.email || ''} onChange={(event) => updateUser(user.id, { email: event.target.value })} /></label>
              <label>WhatsApp<input type="tel" value={user.whatsapp || ''} onChange={(event) => updateUser(user.id, { whatsapp: event.target.value })} placeholder="+39..." /></label>
              <label className="permission-active"><input type="checkbox" checked={user.active} disabled={user.id === profile.id} onChange={(event) => updateUser(user.id, { active: event.target.checked })} /> Attivo</label>
              <label className="permission-active"><input type="checkbox" checked={Boolean(user.is_test)} onChange={(event) => updateUser(user.id, { is_test: event.target.checked })} /> Utente test</label>
              <button className="secondary-button" type="button" onClick={() => saveProfile(user)} disabled={saving}><Save size={15} /> Salva modifiche</button>
            </div>
            {user.permissions?.category === 'room_assistant'
              ? <div className="form-notice">Accesso fisso: visualizza esclusivamente le feste odierne e può registrare lo scarico magazzino.</div>
              : <div className="permissions-table-wrap"><table className="permissions-table"><thead><tr><th>Area</th>{Object.entries(actionLabels).map(([action, label]) => <th key={action}>{label}</th>)}</tr></thead><tbody>
                {AREA_IDS.map((area) => <tr key={area}><td>{areaLabels[area]}</td>{Object.keys(actionLabels).map((action) => <td key={action}><input type="checkbox" checked={user.role === 'admin' || Boolean(user.permissions?.[area]?.[action])} disabled={user.role === 'admin'} onChange={() => togglePermission(user, area, action)} aria-label={`${areaLabels[area]}: ${actionLabels[action]}`} /></td>)}</tr>)}
              </tbody></table></div>}
          </div>}
        </article>)}
      </div>}
      {message && <div className="settings-user-message" role="status">{message}</div>}
    </section>

    {modalOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setModalOpen(false)}>
      <section className="client-modal user-create-modal" role="dialog" aria-modal="true" aria-labelledby="user-create-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading"><div><p className="eyebrow">GESTIONE ACCESSI</p><h2 id="user-create-title">Nuovo utente</h2></div><button className="icon-button" type="button" onClick={() => setModalOpen(false)} aria-label="Chiudi"><X size={19} /></button></div>
        <form onSubmit={createUser}>
          <div className="user-create-grid">
            <label>Nome utente *<input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} pattern="[A-Za-z0-9._-]{2,32}" required autoFocus /></label>
            <label>Nome visualizzato *<input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} required /></label>
            <label>Password provvisoria *<input type="password" minLength="8" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required /><small>Da cambiare obbligatoriamente al primo accesso.</small></label>
            <label>Ruolo *<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value, category: 'standard', permissions: event.target.value === 'admin' ? FULL_PERMISSIONS : {} })}><option value="user">Utente</option><option value="admin">Amministratore</option></select></label>
            {form.role === 'user' && <label>Categoria utente<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value, permissions: event.target.value === 'room_assistant' ? {} : form.permissions })}><option value="standard">Standard</option><option value="room_assistant">Assistente Sala</option></select></label>}
            <label className="user-test-option"><span><TestTube2 size={17} /> Utente test</span><input type="checkbox" checked={form.isTest} onChange={(event) => setForm({ ...form, isTest: event.target.checked, email: event.target.checked ? '' : form.email, whatsapp: event.target.checked ? '' : form.whatsapp })} /><small>Non richiede né email né WhatsApp ed è identificato chiaramente nei test.</small></label>
            {!form.isTest && <>
              <label>Email *<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></label>
              <label>Numero WhatsApp<input type="tel" value={form.whatsapp} onChange={(event) => setForm({ ...form, whatsapp: event.target.value })} placeholder="+39..." /></label>
            </>}
          </div>
          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={() => setModalOpen(false)}>Annulla</button>
            <button className="primary-button" disabled={saving}><UserPlus size={16} /> {saving ? 'Creazione...' : 'Crea utente'}</button>
          </div>
          {message && <div className="settings-user-message user-create-message" role="alert">{message}</div>}
        </form>
      </section>
    </div>}
  </>;
}
