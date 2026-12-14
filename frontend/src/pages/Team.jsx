import React, { useEffect, useState, useCallback } from 'react';
import { Plus, KeyRound, Pencil, UserX, Copy, ShieldCheck, Users } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge, Modal, Spinner, EmptyState } from '../components/ui';

export default function Team() {
  const { employee: me } = useAuth();
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [addModal, setAddModal] = useState(false);
  const [editModal, setEditModal] = useState(null);
  const [creds, setCreds] = useState(null); // {employeeId, pin, name}
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try { const { employees } = await api.listEmployees(); setEmployees(employees); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (me?.role === 'admin') load(); else setLoading(false); }, [me, load]);

  const openAdd = () => {
    setForm({ name: '', email: '', role: 'employee' });
    setError(''); setAddModal(true);
  };

  const create = async (e) => {
    e.preventDefault();
    if (!form.name || !form.name.trim()) { setError('Name is required.'); return; }
    setSaving(true);
    try {
      const { employee, credentials } = await api.createEmployee({
        name: form.name, email: form.email, role: form.role,
      });
      setCreds({ employeeId: credentials.employeeId, pin: credentials.pin, name: employee.name });
      setAddModal(false);
      await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateEmployee(editModal.id, {
        name: form.name, email: form.email, role: form.role, status: form.status,
      });
      setEditModal(null); await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const resetPin = async (emp) => {
    if (!window.confirm(`Reset PIN for ${emp.name}? The current PIN will stop working.`)) return;
    const { credentials } = await api.resetPin(emp.id);
    setCreds({ employeeId: credentials.employeeId, pin: credentials.pin, name: emp.name });
  };

  const deactivate = async (emp) => {
    if (!window.confirm(`Deactivate ${emp.name}? They won't be able to sign in.`)) return;
    await api.deleteEmployee(emp.id);
    await load();
  };

  const copyCreds = () => {
    const text = `Employee ID: ${creds.employeeId}\nPIN: ${creds.pin}`;
    navigator.clipboard?.writeText(text);
  };

  if (me?.role !== 'admin') {
    return (
      <div className="page">
        <EmptyState icon={ShieldCheck} title="Admin only" hint="Only administrators can manage team members and issue employee IDs." />
      </div>
    );
  }

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Team</h2>
          <div className="muted">Create employee IDs, issue PINs and manage access.</div>
        </div>
        <button className="btn btn-primary" onClick={openAdd}><Plus size={16} /> Add employee</button>
      </div>

      {loading ? <Spinner size={26} /> : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Employee ID</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Avatar name={e.name} size={32} />
                      <strong>{e.name}</strong>
                    </div>
                  </td>
                  <td><code style={{ background: '#f3f2f8', padding: '2px 6px', borderRadius: 4 }}>{e.employee_id}</code></td>
                  <td className="text-2">{e.email || '—'}</td>
                  <td><Badge tone={e.role === 'admin' ? 'purple' : e.role === 'viewer' ? 'gray' : 'blue'}>{e.role}</Badge></td>
                  <td><Badge tone={e.status === 'active' ? 'green' : 'gray'}>{e.status}</Badge></td>
                  <td>
                    <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn btn-sm" onClick={() => resetPin(e)} title="Reset PIN"><KeyRound size={14} /></button>
                      <button className="btn btn-sm" onClick={() => { setForm({ ...e }); setError(''); setEditModal(e); }} title="Edit"><Pencil size={14} /></button>
                      <button className="btn btn-sm btn-danger" onClick={() => deactivate(e)} disabled={e.id === me.id} title="Deactivate"><UserX size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add employee */}
      <Modal
        open={addModal}
        title="Add employee"
        onClose={() => setAddModal(false)}
        footer={
          <>
            <button className="btn" onClick={() => setAddModal(false)}>Cancel</button>
            <button className="btn btn-primary" onClick={create} disabled={saving}>{saving ? 'Creating…' : 'Create & issue ID'}</button>
          </>
        }
      >
        {error && <div className="login-error">{error}</div>}
        <div className="field">
          <label>Full name *</label>
          <input className="input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </div>
        <div className="field">
          <label>Email</label>
          <input className="input" type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="field">
          <label>Role</label>
          <select className="input" value={form.role || 'employee'} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="employee">Employee</option>
            <option value="viewer">Viewer (read-only)</option>
            <option value="admin">Administrator</option>
          </select>
        </div>
        <div className="login-hint">A unique employee ID (e.g. EMP005) and a secure 6-digit PIN will be generated automatically.</div>
      </Modal>

      {/* Edit employee */}
      <Modal
        open={!!editModal}
        title="Edit employee"
        onClose={() => setEditModal(null)}
        footer={
          <>
            <button className="btn" onClick={() => setEditModal(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={saveEdit} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </>
        }
      >
        {error && <div className="login-error">{error}</div>}
        <div className="field">
          <label>Full name</label>
          <input className="input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field">
          <label>Email</label>
          <input className="input" type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Role</label>
            <select className="input" value={form.role || 'employee'} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="employee">Employee</option>
              <option value="viewer">Viewer (read-only)</option>
              <option value="admin">Administrator</option>
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Status</label>
            <select className="input" value={form.status || 'active'} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>
      </Modal>

      {/* Generated credentials */}
      <Modal open={!!creds} title="Credentials issued" onClose={() => setCreds(null)}
        footer={<button className="btn btn-primary" onClick={() => setCreds(null)}>Done</button>}>
        <p className="muted">Share these securely with <strong>{creds?.name}</strong>. The PIN is shown only once.</p>
        <div className="field">
          <label>Employee ID</label>
          <div className="pin-box" style={{ letterSpacing: 3, fontSize: 18 }}>{creds?.employeeId}</div>
        </div>
        <div className="field">
          <label>PIN</label>
          <div className="pin-box">{creds?.pin}</div>
        </div>
        <button className="btn" onClick={copyCreds} style={{ width: '100%', justifyContent: 'center' }}><Copy size={15} /> Copy to clipboard</button>
      </Modal>
    </div>
  );
}
