import { useState } from 'react';
import { LockKeyhole, LogIn } from 'lucide-react';
import { api, setToken } from './api';

export default function Login() {
  const [username, setUsername] = useState('RE');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const { token, user } = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setToken(token);
      window.dispatchEvent(new CustomEvent('gestionale-login', { detail: user }));
    } catch (loginError) {
      setError(loginError.message);
    }
    setLoading(false);
  };

  return <div className="login-page"><section className="login-card">
    <div className="login-icon"><LockKeyhole size={28} /></div>
    <p className="eyebrow">GESTIONALE MULTIUTENTE</p>
    <h1>Accedi al tuo spazio</h1>
    <p>Inserisci le credenziali assegnate dall’amministratore.</p>
    <form onSubmit={submit}>
      <label>Nome utente<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required /></label>
      <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="primary-button" disabled={loading}><LogIn size={17} /> {loading ? 'Accesso...' : 'Accedi'}</button>
    </form>
  </section></div>;
}
