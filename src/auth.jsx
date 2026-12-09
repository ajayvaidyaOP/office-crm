import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, tokenStore } from './api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);

  // Restore an existing session on mount (Bearer token or the HttpOnly cookie
  // issued at sign-in — the server accepts either).
  useEffect(() => {
    api
      .me()
      .then(({ employee }) => setEmployee(employee))
      .catch(() => {
        /* not signed in (or session expired) — show the login screen */
      })
      .finally(() => setLoading(false));
  }, []);

  // Any API call that comes back 401 broadcasts this event so every part of
  // the app agrees the session is gone — no full-page reload needed.
  useEffect(() => {
    const onUnauthorized = () => setEmployee(null);
    window.addEventListener('crm:unauthorized', onUnauthorized);
    return () => window.removeEventListener('crm:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (employeeId, pin) => {
    const { token, employee } = await api.login(employeeId, pin);
    if (token) tokenStore.set(token);
    setEmployee(employee);
    return employee;
  }, []);

  const logout = useCallback(() => {
    api.logout().catch(() => {});
    tokenStore.clear();
    setEmployee(null);
    // RequireAuth redirects to /login via client-side navigation.
  }, []);

  const refresh = useCallback(async () => {
    const { employee } = await api.me();
    setEmployee(employee);
    return employee;
  }, []);

  return (
    <AuthContext.Provider value={{ employee, loading, login, logout, refresh, setEmployee }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
