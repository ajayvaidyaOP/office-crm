import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Trash2, GripVertical, CalendarClock, Download } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Modal, Spinner, Avatar, EmptyState, DEAL_TONE } from '../components/ui';
import Attachments from '../components/Attachments';
import { formatMoney, formatDate } from '../utils';

const STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const STAGE_TONE = {
  new: 'gray', contacted: 'blue', qualified: 'purple', proposal: 'amber', won: 'green', lost: 'red',
};

export default function Pipeline() {
  const { employee } = useAuth();
  const isViewer = employee?.role === 'viewer';
  const [searchParams, setSearchParams] = useSearchParams();
  const [deals, setDeals] = useState([]);
  const [exportError, setExportError] = useState('');
  const [employees, setEmployees] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dragOver, setDragOver] = useState(null);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [d, e, c] = await Promise.all([
        api.listDeals(),
        api.listEmployeesPublic(),
        api.listContacts(),
      ]);
      setDeals(d.deals);
      setEmployees(e.employees);
      setContacts(c.contacts);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Honor ?new=1 from the quick-create menu.
  const wantsNew = searchParams.get('new');
  useEffect(() => {
    if (wantsNew === '1') {
      openCreate();
      searchParams.delete('new');
      setSearchParams(searchParams, { replace: true });
    }
  }, [wantsNew]); // eslint-disable-line

  const exportCsv = async () => {
    setExportError('');
    try {
      await api.downloadCsv('deals');
    } catch (err) {
      setExportError(err.message || 'Export failed.');
    }
  };

  const moveStage = async (id, stage) => {
    if (isViewer) return;
    const deal = deals.find((d) => d.id === id);
    if (!deal || deal.stage === stage) return;
    setDeals((prev) => prev.map((d) => (d.id === id ? { ...d, stage } : d)));
    try {
      await api.updateDeal(id, { stage });
    } catch (err) {
      await load();
    }
  };

  const openCreate = () => {
    setForm({ title: '', contact_id: '', owner_id: employee.id, stage: 'new', amount: '', currency: 'USD', close_date: '' });
    setError(''); setModal('create');
  };
  const openEdit = (d) => {
    setForm({ ...d, contact_id: d.contact_id || '', owner_id: d.owner_id || '', amount: String(d.amount) });
    setError(''); setModal('edit');
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.title || !form.title.trim()) { setError('Deal title is required.'); return; }
    setSaving(true);
    try {
      const payload = {
        title: form.title, contact_id: form.contact_id ? Number(form.contact_id) : null,
        owner_id: form.owner_id ? Number(form.owner_id) : null, stage: form.stage,
        amount: Number(form.amount) || 0, currency: form.currency, close_date: form.close_date || null,
      };
      if (modal === 'create') await api.createDeal(payload);
      else await api.updateDeal(form.id, payload);
      setModal(null); await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const remove = async (d) => {
    if (!window.confirm(`Delete deal "${d.title}"?`)) return;
    await api.deleteDeal(d.id); await load();
  };

  const nameOf = (id, list) => (list.find((x) => x.id === id) || {}).name || '—';

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Sales Pipeline</h2>
          <div className="muted">Drag a deal to change its stage, or use the menu on each card.</div>
        </div>
        <div className="row-actions">
          <button className="btn" onClick={exportCsv}><Download size={16} /> Export CSV</button>
          {!isViewer && <button className="btn btn-primary" onClick={openCreate}><Plus size={16} /> New deal</button>}
        </div>
      </div>
      {exportError && <div className="login-error" role="alert">{exportError}</div>}

      {loading ? <Spinner size={28} /> : (
        <div className="kanban">
          {STAGES.map((stage) => {
            const items = deals.filter((d) => d.stage === stage);
            const total = items.reduce((s, d) => s + Number(d.amount || 0), 0);
            return (
              <div
                key={stage}
                className={`kanban-col${dragOver === stage ? ' drag-over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(stage); }}
                onDragLeave={() => setDragOver((s) => (s === stage ? null : s))}
                onDrop={(e) => { e.preventDefault(); const id = Number(e.dataTransfer.getData('text/plain')); setDragOver(null); if (id) moveStage(id, stage); }}
              >
                <div className="kanban-col-head">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Badge tone={STAGE_TONE[stage]}>{stage}</Badge>
                    <span className="kc-count">{items.length}</span>
                  </span>
                  <span className="kc-count">{formatMoney(total)}</span>
                </div>

                {items.map((d) => (
                  <div
                    key={d.id}
                    className="deal-card"
                    draggable={!isViewer}
                    onDragStart={(e) => { if (isViewer) { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', String(d.id)); }}
                  >
                    <div className="row-between">
                      <span className="deal-title">{d.title}</span>
                      {!isViewer && <span className="muted" style={{ cursor: 'grab' }}><GripVertical size={14} /></span>}
                    </div>
                    <div className="deal-amount">{formatMoney(d.amount, d.currency)}</div>
                    <div className="deal-foot">
                      <span className="deal-contact">{d.contact_name || 'No contact'}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Avatar name={d.owner_name || '?'} size={20} />
                      </span>
                    </div>
                    <div className="deal-foot">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <CalendarClock size={12} /> {d.close_date ? formatDate(d.close_date) : 'No date'}
                      </span>
                      <span className="row-actions">
                        {!isViewer && <button className="icon-btn" style={{ width: 26, height: 26, fontSize: 16 }} onClick={() => openEdit(d)} aria-label={`Edit ${d.title}`}><Pencil size={13} /></button>}
                        {!isViewer && <button className="icon-btn" style={{ width: 26, height: 26, fontSize: 16, color: 'var(--red)' }} onClick={() => remove(d)} aria-label={`Delete ${d.title}`}><Trash2 size={13} /></button>}
                      </span>
                    </div>
                  </div>
                ))}

                {items.length === 0 && <div className="muted center" style={{ fontSize: 12, padding: '8px 0' }}>Drop deals here</div>}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={!!modal}
        title={modal === 'edit' ? 'Edit deal' : 'New deal'}
        onClose={() => setModal(null)}
        footer={
          <>
            <button className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </>
        }
      >
        {error && <div className="login-error">{error}</div>}
        <div className="field">
          <label>Deal title *</label>
          <input className="input" value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Contact</label>
            <select className="input" value={form.contact_id || ''} onChange={(e) => setForm({ ...form, contact_id: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">No contact</option>
              {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Owner</label>
            <select className="input" value={form.owner_id || ''} onChange={(e) => setForm({ ...form, owner_id: e.target.value ? Number(e.target.value) : '' })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 2 }}>
            <label>Amount</label>
            <input className="input" type="number" min="0" value={form.amount || ''} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Currency</label>
            <select className="input" value={form.currency || 'USD'} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {['USD', 'EUR', 'GBP', 'INR'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Stage</label>
            <select className="input" value={form.stage || 'new'} onChange={(e) => setForm({ ...form, stage: e.target.value })}>
              {STAGES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Expected close date</label>
            <input className="input" type="date" value={form.close_date || ''} onChange={(e) => setForm({ ...form, close_date: e.target.value })} />
          </div>
        </div>
        {modal === 'edit' && form.id && (
          <div className="deal-attach-wrap" style={{ marginTop: 4 }}>
            <Attachments entityType="deal" entityId={form.id} />
          </div>
        )}
      </Modal>
    </div>
  );
}
