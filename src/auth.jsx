import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, configuredApi, getToken, setToken } from './api';
import { startSharedStorage, stopSharedStorage } from './sharedStorage';

export const AREA_IDS = ['dashboard', 'partyhouse', 'laboratorio', 'mascotte', 'warehouse', 'external-services', 'cash', 'tasks', 'settings'];
export const FULL_PERMISSIONS = Object.fromEntries(AREA_IDS.map((area) => [area, {
  access: true,
  create: true,
  edit: true,
  delete: true,
  sensitive: true,
}]));

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(configuredApi && Boolean(getToken()));

  const loadProfile = async (userId) => {
    if (!userId) {
      setProfile(null);
      setLoading(false);
      return;
    }
    const { user } = await api('/api/auth/me');
    setProfile(user);
    setLoading(false);
  };

  useEffect(() => {
    if (configuredApi && getToken()) {
      api('/api/auth/me').then(({ user }) => {
        setSession({ user });
        setProfile(user);
        if (user.permissions?.category !== 'room_assistant') startSharedStorage(user.id, user.role === 'admin').catch(() => {});
        setLoading(false);
      }).catch(() => {
        setToken(null);
        setLoading(false);
      });
    }
    const onLogin = (event) => {
      setSession({ user: event.detail });
      setProfile(event.detail);
      if (event.detail.permissions?.category !== 'room_assistant') startSharedStorage(event.detail.id, event.detail.role === 'admin').catch(() => {});
      setLoading(false);
    };
    window.addEventListener('gestionale-login', onLogin);
    const onPasswordChanged = (event) => {
      setSession({ user: event.detail });
      setProfile(event.detail);
    };
    window.addEventListener('gestionale-password-changed', onPasswordChanged);
    return () => {
      window.removeEventListener('gestionale-login', onLogin);
      window.removeEventListener('gestionale-password-changed', onPasswordChanged);
    };
  }, []);

  const value = useMemo(() => ({
    session,
    profile,
    loading,
    configured: configuredApi,
    permissions: profile?.role === 'admin' ? FULL_PERMISSIONS : (profile?.permissions || {}),
    can: (area, action = 'access') => profile?.role === 'admin' || profile?.permissions?.[area]?.[action] === true,
    signOut: () => {
      setToken(null);
      stopSharedStorage();
      setSession(null);
      setProfile(null);
    },
    refreshProfile: () => loadProfile(session?.user?.id),
  }), [session, profile, loading]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
