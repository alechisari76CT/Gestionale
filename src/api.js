const API_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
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
  if (!response.ok) throw new Error(data.message || `Richiesta fallita (${response.status})`);
  return data;
}

export const eventStreamUrl = () => {
  const token = getToken();
  return `${API_URL}/api/workspace/events?token=${encodeURIComponent(token || '')}`;
};
