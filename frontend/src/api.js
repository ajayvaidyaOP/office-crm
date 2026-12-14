/**
 * Thin API client. Attaches the bearer token, normalizes errors, and exposes
 * one method per endpoint. Shared token helpers live on `tokenStore`.
 *
 * Auth is dual-mode: the server also sets an HttpOnly cookie at sign-in, so
 * sessions keep working in embedded/preview environments where Authorization
 * headers or localStorage are unavailable. On 401 we clear the stored token
 * and emit `crm:unauthorized`; the auth provider routes the user to /login
 * via client-side navigation (no full-page reload, no kick-loop).
 */

const TOKEN_KEY = 'office_crm_token';

// In-memory fallback so the session survives even when localStorage is
// blocked (third-party iframes, strict privacy modes).
let memoryToken = null;

export const tokenStore = {
  get: () => {
    try {
      const v = localStorage.getItem(TOKEN_KEY);
      if (v) return v;
    } catch (_) {
      /* localStorage unavailable — fall back to memory */
    }
    return memoryToken;
  },
  set: (t) => {
    memoryToken = t;
    try {
      localStorage.setItem(TOKEN_KEY, t);
    } catch (_) {
      /* ignore — memoryToken already holds it */
    }
  },
  clear: () => {
    memoryToken = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (_) {
      /* ignore */
    }
  },
};

function unauthorized() {
  tokenStore.clear();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('crm:unauthorized'));
  }
}

async function req(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const t = tokenStore.get();
  if (t) headers.Authorization = `Bearer ${t}`;

  // Carry the token as a query param too — the fallback channel that
  // survives embedded previews that strip headers and block cookies.
  let url = `/api${path}`;
  if (t) url += (url.includes('?') ? '&' : '?') + `access_token=${encodeURIComponent(t)}`;

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin', // send the HttpOnly session cookie when present
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    const err = new Error('Network error. Check your connection and try again.');
    err.status = 0;
    throw err;
  }

  let data = {};
  try {
    data = await res.json();
  } catch (_) {
    data = {};
  }

  if (res.status === 401) {
    unauthorized();
    const err = new Error(data.error || 'Session expired. Please sign in again.');
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed.');
    err.status = res.status;
    throw err;
  }
  return data;
}

function qs(params) {
  const sp = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, v);
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  // auth
  login: (employeeId, pin) => req('POST', '/auth/login', { employeeId, pin }),
  mfaVerify: (mfa_token, code) => req('POST', '/auth/mfa/verify', { mfa_token, code }),
  mfaStatus: () => req('GET', '/auth/mfa/status'),
  mfaEnroll: () => req('POST', '/auth/mfa/enroll'),
  mfaEnable: (code) => req('POST', '/auth/mfa/enable', { code }),
  mfaDisable: (pin) => req('POST', '/auth/mfa/disable', { pin }),
  mfaRegenerateRecoveryCodes: () => req('POST', '/auth/mfa/recovery-codes'),
  logoutAll: () => req('POST', '/auth/logout-all'),
  logout: () => req('POST', '/auth/logout'),
  me: () => req('GET', '/auth/me'),
  changePin: (currentPin, newPin) => req('POST', '/auth/change-pin', { currentPin, newPin }),

  // employees (admin)
  listEmployees: () => req('GET', '/employees'),
  listEmployeesPublic: () => req('GET', '/employees/public'),
  createEmployee: (payload) => req('POST', '/employees', payload),
  resetPin: (id) => req('POST', `/employees/${id}/reset-pin`),
  updateEmployee: (id, payload) => req('PATCH', `/employees/${id}`, payload),
  deleteEmployee: (id) => req('DELETE', `/employees/${id}`),

  // contacts
  listContacts: (params, cursor) => req('GET', `/contacts${qs({ ...(params || {}), ...(cursor ? { cursor } : {}) })}`),
  createContact: (payload) => req('POST', '/contacts', payload),
  updateContact: (id, payload) => req('PATCH', `/contacts/${id}`, payload),
  deleteContact: (id) => req('DELETE', `/contacts/${id}`),

  // deals
  listDeals: () => req('GET', '/deals'),
  createDeal: (payload) => req('POST', '/deals', payload),
  updateDeal: (id, payload) => req('PATCH', `/deals/${id}`, payload),
  deleteDeal: (id) => req('DELETE', `/deals/${id}`),

  // tasks
  listTasks: (params) => req('GET', `/tasks${qs(params)}`),
  createTask: (payload) => req('POST', '/tasks', payload),
  updateTask: (id, payload) => req('PATCH', `/tasks/${id}`, payload),
  deleteTask: (id) => req('DELETE', `/tasks/${id}`),

  // aggregates
  dashboard: () => req('GET', '/dashboard'),
  activity: (limit = 30, cursor = 0) => req('GET', `/activity?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`),
  reports: (from, to) => req('GET', `/reports${qs({ from, to })}`),
  contactTimeline: (id) => req('GET', `/contacts/${id}/timeline`),
  // calendar feed + hygiene + integrations
  icsToken: () => req('POST', '/calendar/token'),
  contactDuplicates: () => req('GET', '/contacts/duplicates'),
  mergeContacts: (keepId, mergeIds) => req('POST', '/contacts/merge', { keep_id: keepId, merge_ids: mergeIds }),
  sendContactEmail: (id, payload) => req('POST', `/contacts/${id}/email`, payload),
  // audit log (admin) — cursor paginated, newest first
  auditLog: (limit, cursor, action) => req('GET', `/audit?limit=${limit || 50}${cursor ? `&cursor=${cursor}` : ''}${action ? `&action=${encodeURIComponent(action)}` : ''}`),
  // outbound webhooks (admin)
  listWebhooks: () => req('GET', '/webhooks'),
  createWebhook: (payload) => req('POST', '/webhooks', payload),
  updateWebhook: (id, payload) => req('PATCH', `/webhooks/${id}`, payload),
  testWebhook: (id) => req('POST', `/webhooks/${id}/test`),
  deleteWebhook: (id) => req('DELETE', `/webhooks/${id}`),
  integrationStatus: () => req('GET', '/integrations/status'),
  search: (q) => req('GET', `/search?q=${encodeURIComponent(q)}`),

  // custom fields (admin-defined contact attributes)
  customFields: (entity = 'contact') => req('GET', `/custom-fields?entity=${encodeURIComponent(entity)}`),
  createCustomField: (payload) => req('POST', '/custom-fields', payload),
  deleteCustomField: (id) => req('DELETE', `/custom-fields/${id}`),

  // GDPR: download everything the CRM holds about the caller
  gdprExport: async () => {
    const t = tokenStore.get();
    const res = await fetch('/api/gdpr/export', {
      headers: t ? { Authorization: `Bearer ${t}` } : {},
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('Export failed. Please try again.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'office-crm-export.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  anonymizeContact: (id) => req('POST', `/contacts/${id}/anonymize`),

  // notifications (persistent, cross-device) + dismiss-on-this-browser alerts stay in the bell
  notifications: () => req('GET', '/notifications'),
  markNotificationsRead: (id) => req('POST', '/notifications/read', id ? { id } : {}),
  dismissNotification: (id) => req('DELETE', `/notifications/${id}`),

  // bulk contact actions — one round trip for a multi-select
  bulkContacts: (ids, action, value) => req('POST', '/contacts/bulk', { ids, action, value }),

  // CSV import/export — downloads via fetch+blob so no token ever rides a URL
  importContactsCsv: (csvText) => req('POST', '/import/contacts', { csv: csvText }),
  downloadCsv: async (kind) => {
    const t = tokenStore.get();
    const res = await fetch(`/api/export/${kind}.csv`, {
      headers: t ? { Authorization: `Bearer ${t}` } : {},
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('Export failed. Please try again.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const cd = res.headers.get('Content-Disposition') || '';
    const match = cd.match(/filename="?([^";]+)"?/);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : `${kind}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // attachments — uploads are multipart; downloads go through fetch+blob so
  // the bearer token never rides a URL.
  listAttachments: (entityType, entityId) => req('GET', `/attachments?entity_type=${entityType}&entity_id=${entityId}`),
  uploadAttachment: async (entityType, entityId, file) => {
    const t = tokenStore.get();
    const body = new FormData();
    body.append('entity_type', entityType);
    body.append('entity_id', String(entityId));
    body.append('file', file);
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: t ? { Authorization: `Bearer ${t}` } : {},
      credentials: 'same-origin',
      body,
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON */ }
    if (!res.ok) throw new Error((data && data.error) || 'Upload failed.');
    return data;
  },
  downloadAttachment: async (id, filename) => {
    const t = tokenStore.get();
    const res = await fetch(`/api/attachments/${id}/download`, {
      headers: t ? { Authorization: `Bearer ${t}` } : {},
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error('Download failed.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'attachment';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  deleteAttachment: (id) => req('DELETE', `/attachments/${id}`),

  // chat
  chatMessages: () => req('GET', '/chat/messages'),
  sendChat: (text) => req('POST', '/chat/messages', { text }),
};

export default api;
