import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from './api';

export default function PasswordChange() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (password !== confirm) {
      setError('Le password non coincidono.');
      return;
    }
    setSaving(true);
    try {
      const { user } = await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ password }) });
      window.dispatchEvent(new CustomEvent('gestionale-password-changed', { detail: user }));
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSaving(false);
    }
  };

  return <div className="login-page"><section className="login-card">
    <div className="login-icon"><KeyRound size={28} /></div>
    <p className="eyebrow">PRIMO ACCESSO</p>
    <h1>Cambia la password</h1>
    <p>La password provvisoria deve essere sostituita prima di continuare.</p>
    <form onSubmit={submit}>
      <label>Nuova password<input type="password" minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="new-password" /></label>
      <label>Conferma password<input type="password" minLength="8" value={confirm} onChange={(event) => setConfirm(event.target.value)} required autoComplete="new-password" /></label>
      {error && <div className="form-error">{error}</div>}
      <button className="primary-button" disabled={saving}><KeyRound size={17} /> {saving ? 'Salvataggio...' : 'Salva password'}</button>
    </form>
  </section></div>;
}
