import React, { useState } from 'react';
import { KeyRound, User as UserIcon, CheckCircle2, ShieldCheck, FileDown } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge } from '../components/ui';
import Integrations from '../components/Integrations';
import SecurityMfa from '../components/SecurityMfa';
import CustomFieldsAdmin from '../components/CustomFieldsAdmin';

export default function Settings() {
  const { employee } = useAuth();
  const navigate = useNavigate();
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const changePin = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    if (!/^\d{4,8}$/.test(newPin)) { setErr('New PIN must be 4 to 8 digits.'); return; }
    if (newPin !== confirm) { setErr('New PIN and confirmation do not match.'); return; }
    setSaving(true);
    try {
      const res = await api.changePin(currentPin, newPin);
      // PIN change revokes every other session — keep THIS one alive.
      if (res.token) tokenStore.set(res.token);
      setMsg('Your PIN was updated. All other sessions were signed out.');
      setCurrentPin(''); setNewPin(''); setConfirm('');
    } catch (error) {
      setErr(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <div className="section-bar">
        <h2>Settings</h2>
      </div>

      <div className="settings-wrap">
        {employee?.role === 'admin' && (
          <div className="card owner-card" style={{ marginBottom: 18 }}>
            <div className="card-head"><span className="card-title"><ShieldCheck size={15} style={{ verticalAlign: -2 }} /> Workspace administration</span></div>
            <div className="card-body">
              <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
                You're the workspace owner. From the Team page you can create employee IDs, issue or reset PINs, and deactivate accounts.
              </p>
              <div className="flex gap-8" style={{ flexWrap: 'wrap' }}>
                <button className="btn btn-primary" onClick={() => navigate('/team')}>Open Team manager</button>
              </div>
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-head"><span className="card-title">Profile</span></div>
          <div className="card-body">
            <div className="detail-head" style={{ marginBottom: 0 }}>
              <Avatar name={employee?.name} size={56} />
              <div style={{ flex: 1 }}>
                <div className="dh-name">{employee?.name}</div>
                <div className="dh-sub">{employee?.email}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontFamily: 'monospace', fontSize: 18, fontWeight: 700, color: 'var(--accent)' }}>{employee?.employee_id}</div>
                <Badge tone={employee?.role === 'admin' ? 'purple' : employee?.role === 'viewer' ? 'gray' : 'blue'}>{employee?.role === 'admin' ? 'Workspace owner' : employee?.role === 'viewer' ? 'Viewer · read-only' : 'Team member'}</Badge>
              </div>
            </div>
          </div>
        </div>

        {employee?.role === 'admin' && <Integrations />}
        {employee?.role === 'admin' && <CustomFieldsAdmin />}
        <SecurityMfa />

        <div className="card">
          <div className="card-head"><span className="card-title"><FileDown size={15} style={{ verticalAlign: -2 }} /> Your data</span></div>
          <div className="card-body">
            <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
              Download a JSON export of everything this workspace stores about you — your profile, tasks, activity, notifications and chat messages.
            </p>
            <button className="btn btn-ghost" onClick={() => api.gdprExport().catch((e) => setErr(e.message))}>Export my data</button>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><span className="card-title"><KeyRound size={15} style={{ verticalAlign: -2 }} /> Change PIN</span></div>
          <div className="card-body">
            {msg && <div className="login-hint" style={{ background: 'var(--green-soft)', borderColor: 'var(--green)', color: 'var(--green)', marginBottom: 14 }}>
              <CheckCircle2 size={14} style={{ verticalAlign: -2 }} /> {msg}
            </div>}
            {err && <div className="login-error" style={{ marginBottom: 14 }}>{err}</div>}
            <form onSubmit={changePin}>
              <div className="field">
                <label>Current PIN</label>
                <input className="input" type="password" inputMode="numeric" value={currentPin} onChange={(e) => setCurrentPin(e.target.value)} />
              </div>
              <div className="flex gap-12">
                <div className="field" style={{ flex: 1 }}>
                  <label>New PIN (4–8 digits)</label>
                  <input className="input" type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Confirm new PIN</label>
                  <input className="input" type="password" inputMode="numeric" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </div>
              </div>
              <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Updating…' : 'Update PIN'}</button>
            </form>
            <div className="login-hint" style={{ marginTop: 14 }}>
              <UserIcon size={12} /> Your administrator can also reset your PIN from the Team page if you get locked out.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
