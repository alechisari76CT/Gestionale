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
  const [maintenance, setMaintenance] = useState({ active: false, reason: null });
  const [loading, setLoading] = useState(configuredApi && Boolean(getToken()));

  const refreshMaintenance = async () => {
    if (!configuredApi || !getToken()) {
      setMaintenance({ active: false, reason: null });
      return;
    }
    try {
      const data = await api('/api/devops/maintenance');
      setMaintenance(data.maintenance || { active: false, reason: null });
    } catch (error) {
      console.warn('Stato Maintenance Mode temporaneamente non disponibile.', error.message);
    }
  };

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
        if (user.permissions?.category !== 'room_assistant') startSharedStorage(user.id, ['admin', 'super_admin'].includes(user.role)).catch(() => {});
        refreshMaintenance();
        setLoading(false);
      }).catch(() => {
        setToken(null);
        setLoading(false);
      });
    }
    const onLogin = (event) => {
      setSession({ user: event.detail });
      setProfile(event.detail);
      if (event.detail.permissions?.category !== 'room_assistant') startSharedStorage(event.detail.id, ['admin', 'super_admin'].includes(event.detail.role)).catch(() => {});
      refreshMaintenance();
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

  useEffect(() => {
    if (!profile?.id || !configuredApi) return undefined;
    const refresh = () => refreshMaintenance();
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('gestionale-maintenance-updated', refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('gestionale-maintenance-updated', refresh);
      window.clearInterval(timer);
    };
  }, [profile?.id]);

  const value = useMemo(() => ({
    session,
    profile,
    loading,
    configured: configuredApi,
    maintenance,
    refreshMaintenance,
    permissions: ['admin', 'super_admin'].includes(profile?.role) ? FULL_PERMISSIONS : (profile?.permissions || {}),
    can: (area, action = 'access') => ['admin', 'super_admin'].includes(profile?.role) || profile?.permissions?.[area]?.[action] === true,
    signOut: () => {
      setToken(null);
      stopSharedStorage();
      setSession(null);
      setProfile(null);
      setMaintenance({ active: false, reason: null });
    },
    refreshProfile: () => loadProfile(session?.user?.id),
  }), [session, profile, loading, maintenance]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
