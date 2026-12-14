import React, { useCallback, useEffect, useState } from 'react';
import { Webhook, Mail, Trash2, Zap, KeyRound, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Badge } from './ui';

const EVENT_OPTIONS = ['*', 'task_assigned', 'task_reassigned', 'deal_won', 'deal_lost', 'contact_created', 'deal_created', 'test'];

/** Admin-only integrations panel: email transport status + outbound webhooks. */
export default function Integrations() {
  const [status, setStatus] = useState(null);
  const [hooks, setHooks] = useState([]);
  const [events, setEvents] = useState(['*']);
  const [url, setUrl] = useState('');
  const [hookEvents, setHookEvents] = useState('*');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [newSecret, setNewSecret] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [s, h] = await Promise.all([api.integrationStatus(), api.listWebhooks()]);
      setStatus(s);
      setHooks(h.webhooks || []);
      setEvents(h.events || ['*']);
    } catch (err) {
      setError(err.message || 'Could not load integrations.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const addHook = async (e) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    setBusy(true); setError(''); setNotice(''); setNewSecret('');
    try {
      const { webhook } = await api.createWebhook({ url: trimmed, events: hookEvents });
      setNewSecret(webhook.secret || '');
      setUrl(''); setHookEvents('*');
      setNotice('Webhook created. Copy the secret now — it is shown only once.');
      await load();
    } catch (err) {
      setError(err.message || 'Could not create the webhook.');
    } finally {
      setBusy(false);
    }
  };

  const toggleHook = async (hook) => {
    try {
      await api.updateWebhook(hook.id, { active: !hook.active });
      await load();
    } catch (err) {
      setError(err.message || 'Update failed.');
    }
  };

  const testHook = async (hook) => {
    try {
      await api.testWebhook(hook.id);
      setNotice(`Test delivery to ${hook.url} succeeded.`);
      setError('');
    } catch (err) {
      setError(err.message || 'Test delivery failed.');
    }
  };

  const removeHook = async (hook) => {
    if (!window.confirm(`Delete webhook for ${hook.url}?`)) return;
    try {
      await api.deleteWebhook(hook.id);
      await load();
    } catch (err) {
      setError(err.message || 'Delete failed.');
    }
  };

  const emailBadge = status?.email?.mode === 'smtp'
    ? { tone: 'green', label: 'SMTP configured' }
    : status?.email?.mode === 'json'
      ? { tone: 'amber', label: 'JSON transport (dev — prints to server log)' }
      : { tone: 'red', label: 'Not configured (set SMTP_URL on the server)' };

  return (
    <div className="card">
      <div className="card-head"><span className="card-title"><Webhook size={15} style={{ verticalAlign: -2 }} /> Integrations</span></div>
      <div className="card-body">
        <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
          Outbound webhooks fire on CRM events (task assigned, deal won/lost, contact created…). Use them to bridge into
          Zapier/Make, a WhatsApp gateway, or your accounting stack — each delivery is HMAC-SHA256 signed in the
          <code> X-CRM-Signature</code> header.
        </p>

        {error && <div className="login-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
        {notice && <div className="login-hint" role="status" style={{ marginBottom: 10 }}>{notice}</div>}

        <div className="integration-row">
          <Mail size={15} />
          <div style={{ flex: 1 }}>
            <strong>Email delivery</strong>
            <div className="muted" style={{ fontSize: 12 }}>Send email from any contact&apos;s detail pane. From: <code>{status?.email?.from || '—'}</code></div>
          </div>
          <Badge tone={emailBadge.tone}>{emailBadge.label}</Badge>
        </div>

        <form onSubmit={addHook} className="integration-row" style={{ gap: 8 }}>
          <input
            className="input"
            style={{ flex: 2 }}
            type="url"
            placeholder="https://hooks.example.com/crm"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Webhook URL"
            required
          />
          <select className="input" style={{ flex: 1 }} value={hookEvents} onChange={(e) => setHookEvents(e.target.value)} aria-label="Events">
            {EVENT_OPTIONS.map((ev) => <option key={ev} value={ev}>{ev}</option>)}
          </select>
          <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add webhook'}</button>
        </form>

        {newSecret && (
          <div className="login-hint" role="status" style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={14} /> <span>Secret (copy now, shown once): <code>{newSecret}</code></span>
          </div>
        )}

        {hooks.length === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>No webhooks yet.</div>
        ) : (
          <div className="attach-list" style={{ marginTop: 6 }}>
            {hooks.map((hook) => (
              <div className="attach-item" key={hook.id}>
                <span className="attach-ic"><Webhook size={14} /></span>
                <div className="attach-main">
                  <div className="attach-name" title={hook.url}>{hook.url}</div>
                  <div className="attach-meta">events: {hook.events} · {hook.active ? 'active' : 'paused'} · secret …{String(hook.secret).slice(-4)}</div>
                </div>
                <button className="attach-btn" onClick={() => testHook(hook)} title="Send test delivery" aria-label="Send test"><Zap size={14} /></button>
                <button className="attach-btn" onClick={() => toggleHook(hook)} title={hook.active ? 'Pause' : 'Resume'} aria-label={hook.active ? 'Pause webhook' : 'Resume webhook'}>
                  <RefreshCw size={14} />
                </button>
                <button className="attach-btn danger" onClick={() => removeHook(hook)} title="Delete" aria-label="Delete webhook"><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
