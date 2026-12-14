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

  // Credentials step; resolves with either an employee (signed in) or
  // { mfa_required: true, mfa_token } when the account has MFA enabled.
  const login = useCallback(async (employeeId, pin) => {
    const res = await api.login(employeeId, pin);
    if (res.mfa_required) return res;
    if (res.token) tokenStore.set(res.token);
    setEmployee(res.employee);
    return res.employee;
  }, []);

  const completeMfaLogin = useCallback(async (mfaToken, code) => {
    const res = await api.mfaVerify(mfaToken, code);
    if (res.token) tokenStore.set(res.token);
    setEmployee(res.employee);
    return res.employee;
  }, []);

  const logoutAll = useCallback(async () => {
    try { await api.logoutAll(); } catch (_) { /* revoke is server-side; local state clears regardless */ }
    tokenStore.clear();
    setEmployee(null);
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
    <AuthContext.Provider value={{ employee, loading, login, completeMfaLogin, logout, logoutAll, refresh, setEmployee }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
