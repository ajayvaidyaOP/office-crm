import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Pencil, Trash2, Check, CalendarClock, Flag, User } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge, Modal, Spinner, PRIORITY_TONE, TASK_TONE, Skeleton } from '../components/ui';
import { formatDate } from '../utils';

const STATUSES = ['open', 'in_progress', 'done'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default function Tasks() {
  const { employee } = useAuth();
  const isViewer = employee?.role === 'viewer';
  const [searchParams, setSearchParams] = useSearchParams();
  const [tasks, setTasks] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState('all'); // 'all' | 'mine'
  const [statusFilter, setStatusFilter] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const params = {};
    if (scope === 'mine') params.assignee = employee.id;
    if (statusFilter) params.status = statusFilter;
    try {
      const [t, e] = await Promise.all([api.listTasks(params), api.listEmployeesPublic()]);
      setTasks(t.tasks);
      setEmployees(e.employees);
    } finally {
      setLoading(false);
    }
  }, [scope, statusFilter, employee.id]);

  useEffect(() => { load(); }, [load]);

  // Honor ?new=1 from the quick-create menu; optional &due=YYYY-MM-DD prefills the date.
  const wantsNew = searchParams.get('new');
  const dueParam = searchParams.get('due');
  useEffect(() => {
    if (wantsNew === '1') {
      setForm({ title: '', description: '', assignee_id: employee.id, due_date: dueParam || '', priority: 'normal' });
      setError('');
      setModal('create');
      searchParams.delete('new');
      searchParams.delete('due');
      setSearchParams(searchParams, { replace: true });
    }
  }, [wantsNew]); // eslint-disable-line

  const toggleDone = async (t) => {
    const next = t.status === 'done' ? 'open' : 'done';
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, status: next } : x)));
    try { await api.updateTask(t.id, { status: next }); } catch (_) { load(); }
  };
  const setStatus = async (t, status) => {
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, status } : x)));
    try { await api.updateTask(t.id, { status }); } catch (_) { load(); }
  };

  const openCreate = () => {
    if (isViewer) return;
    setForm({ title: '', description: '', assignee_id: employee.id, due_date: '', priority: 'normal' });
    setError(''); setModal('create');
  };
  const openEdit = (t) => {
    setForm({ ...t, assignee_id: t.assignee_id || '', description: t.description || '' });
    setError(''); setModal('edit');
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.title || !form.title.trim()) { setError('Task title is required.'); return; }
    setSaving(true);
    try {
      const payload = {
        title: form.title, description: form.description,
        assignee_id: form.assignee_id ? Number(form.assignee_id) : null, priority: form.priority, due_date: form.due_date || null,
      };
      if (modal === 'create') await api.createTask(payload);
      else await api.updateTask(form.id, payload);
      setModal(null); await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const remove = async (t) => {
    if (!window.confirm(`Delete task "${t.title}"?`)) return;
    await api.deleteTask(t.id); await load();
  };

  const empName = (id) => (employees.find((e) => e.id === id) || {}).name || 'Unassigned';

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Tasks</h2>
          <div className="muted">Assign, track and close work across your team.</div>
        </div>
        {!isViewer && <button className="btn btn-primary" onClick={openCreate}><Plus size={16} /> New task</button>}
      </div>

      <div className="task-toolbar">
        <div className="row-search" style={{ width: 'auto', background: '#fff' }}>
          <button className={`btn btn-sm${scope === 'all' ? ' btn-primary' : ''}`} onClick={() => setScope('all')}>All</button>
          <button className={`btn btn-sm${scope === 'mine' ? ' btn-primary' : ''}`} onClick={() => setScope('mine')}>Assigned to me</button>
        </div>
        <select className="input" style={{ width: 180 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="task-list">
          {[0, 1, 2, 3].map((i) => (
            <div className="task-card" key={i}>
              <Skeleton width={22} height={22} radius={6} />
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Skeleton width="60%" height={13} />
                <Skeleton width="40%" height={10} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="task-list">
          {tasks.length === 0 && <div className="card"><div className="card-body center muted">No tasks match your filters.</div></div>}
          {tasks.map((t) => (
            <div className="task-card" key={t.id}>
              <span className={`task-check${t.status === 'done' ? ' done' : ''}${isViewer ? ' readonly' : ''}`} onClick={() => !isViewer && toggleDone(t)} role={isViewer ? undefined : 'button'} aria-label={isViewer ? undefined : `Toggle ${t.title}`}>{t.status === 'done' && <Check size={14} />}</span>
              <div className="task-main">
                <div className={`task-title${t.status === 'done' ? ' done' : ''}`}>{t.title}</div>
                <div className="task-meta">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><User size={12} /> {empName(t.assignee_id)}</span>
                  {t.due_date && <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CalendarClock size={12} /> {formatDate(t.due_date)}</span>}
                  <Badge tone={PRIORITY_TONE[t.priority]}><Flag size={11} /> {t.priority}</Badge>
                  <select
                    className="input"
                    style={{ width: 'auto', padding: '2px 6px', fontSize: 12, height: 24 }}
                    value={t.status}
                    disabled={isViewer}
                    onChange={(e) => setStatus(t, e.target.value)}
                  >
                    {STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                  </select>
                </div>
              </div>
              {!isViewer && (
                <div className="row-actions">
                  <button className="icon-btn" style={{ width: 30, height: 30, fontSize: 16 }} onClick={() => openEdit(t)} aria-label={`Edit ${t.title}`}><Pencil size={14} /></button>
                  <button className="icon-btn" style={{ width: 30, height: 30, fontSize: 16, color: 'var(--red)' }} onClick={() => remove(t)} aria-label={`Delete ${t.title}`}><Trash2 size={14} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!modal}
        title={modal === 'edit' ? 'Edit task' : 'New task'}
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
          <label>Title *</label>
          <input className="input" value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} autoFocus />
        </div>
        <div className="field">
          <label>Description</label>
          <textarea value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Assignee</label>
            <select className="input" value={form.assignee_id || ''} onChange={(e) => setForm({ ...form, assignee_id: e.target.value ? Number(e.target.value) : '' })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Priority</label>
            <select className="input" value={form.priority || 'normal'} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Due date</label>
          <input className="input" type="date" value={form.due_date || ''} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
