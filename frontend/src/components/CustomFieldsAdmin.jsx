import React, { useEffect, useState } from 'react';
import { SlidersHorizontal, Trash2, Plus } from 'lucide-react';
import { api } from '../api';
import { Badge } from './ui';

const TYPE_OPTIONS = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date (YYYY-MM-DD)' },
  { value: 'select', label: 'Dropdown (options)' },
];

/**
 * Admin-defined custom fields for contacts (e.g. "GSTIN", "Account tier").
 * Appears on the contact create/edit form as soon as it is saved.
 */
export default function CustomFieldsAdmin() {
  const [fields, setFields] = useState([]);
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [type, setType] = useState('text');
  const [options, setOptions] = useState('');
  const [required, setRequired] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.customFields('contact').then((r) => setFields(r.fields || [])).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setMsg(''); setBusy(true);
    try {
      await api.createCustomField({
        entity: 'contact',
        key: key.trim().toLowerCase(),
        label: label.trim(),
        type,
        options: type === 'select' ? options.split(',').map((o) => o.trim()).filter(Boolean) : undefined,
        required,
      });
      setMsg('Field added — it now appears on contact forms.');
      setKey(''); setLabel(''); setType('text'); setOptions(''); setRequired(false);
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (field) => {
    if (!window.confirm(`Delete field "${field.label}"? Existing values are kept in the database and reappear if the field is re-added.`)) return;
    setErr(''); setMsg('');
    try {
      await api.deleteCustomField(field.id);
      setMsg(`Field "${field.label}" removed.`);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  return (
    <div className="card">
      <div className="card-head"><span className="card-title"><SlidersHorizontal size={15} style={{ verticalAlign: -2 }} /> Custom contact fields</span></div>
      <div className="card-body">
        {msg && <div className="login-hint" style={{ background: 'var(--green-soft)', borderColor: 'var(--green)', color: 'var(--green)', marginBottom: 14 }}>{msg}</div>}
        {err && <div className="login-error" style={{ marginBottom: 14 }}>{err}</div>}

        <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
          Define extra attributes your office tracks on contacts. Values are validated server-side on every write.
        </p>

        {fields.length > 0 && (
          <ul className="custom-field-list" style={{ listStyle: 'none', margin: '0 0 16px', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {fields.map((f) => (
              <li key={f.id} className="integration-row" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <code style={{ fontFamily: 'monospace' }}>{f.key}</code>
                <span style={{ flex: 1 }}>{f.label}</span>
                <Badge tone="gray">{f.type}</Badge>
                {f.required && <Badge tone="amber">required</Badge>}
                <button className="btn btn-sm btn-ghost" title="Delete field" onClick={() => remove(f)} aria-label={`Delete field ${f.label}`}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={submit}>
          <div className="flex gap-12" style={{ flexWrap: 'wrap' }}>
            <div className="field" style={{ flex: '0 0 150px' }}>
              <label>Key</label>
              <input className="input" placeholder="gstin" value={key} onChange={(e) => setKey(e.target.value)} pattern="[a-z][a-z0-9_]*" required />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>Label</label>
              <input className="input" placeholder="GSTIN" value={label} onChange={(e) => setLabel(e.target.value)} required />
            </div>
            <div className="field" style={{ flex: '0 0 150px' }}>
              <label>Type</label>
              <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
                {TYPE_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
          </div>
          {type === 'select' && (
            <div className="field">
              <label>Options (comma-separated)</label>
              <input className="input" placeholder="Gold, Silver, Bronze" value={options} onChange={(e) => setOptions(e.target.value)} />
            </div>
          )}
          <div className="flex gap-12" style={{ alignItems: 'center' }}>
            <label className="flex gap-8" style={{ alignItems: 'center', margin: 0, fontSize: 13 }}>
              <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Adding…' : <><Plus size={15} style={{ verticalAlign: -2 }} /> Add field</>}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
