const configuredApiUrl = String(import.meta.env.VITE_API_URL || '').trim();
const browserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
const localDevelopment = /^http:\/\/(?:127\.0\.0\.1|localhost):517\d?$/.test(browserOrigin);
const API_URL = (configuredApiUrl || (localDevelopment ? 'http://127.0.0.1:3001' : browserOrigin)).replace(/\/$/, '');
const TOKEN_KEY = 'gestionale-api-token';

export const configuredApi = import.meta.env.VITE_MULTIUSER_ENABLED === 'true';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => token
  ? localStorage.setItem(TOKEN_KEY, token)
  : localStorage.removeItem(TOKEN_KEY);

export async function api(path, options = {}) {
  const token = getToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `Richiesta fallita (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    error.payload = data;
    if (data.code === 'MAINTENANCE_MODE_ACTIVE') {
      window.dispatchEvent(new CustomEvent('gestionale-maintenance-updated', { detail: data.maintenance }));
    }
    throw error;
  }
  return data;
}

export const apiUrl = (path) => `${API_URL}${path}`;

export const eventStreamUrl = () => {
  const token = getToken();
  return `${API_URL}/api/workspace/events?token=${encodeURIComponent(token || '')}`;
};
