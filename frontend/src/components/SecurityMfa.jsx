import React, { useEffect, useState } from 'react';
import { ShieldCheck, QrCode, CheckCircle2, AlertCircle, Smartphone, LogOut } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';

/**
 * Two-factor authentication (TOTP, RFC 6238) + session revocation.
 * Enrollment: generate → scan/enter secret → confirm a live code → enabled.
 * Disabling requires the account PIN (not just a session).
 */
export default function SecurityMfa() {
  const { logoutAll } = useAuth();
  const [status, setStatus] = useState(null); // {enabled, pending}
  const [enroll, setEnroll] = useState(null); // {secret, otpauth, qr}
  const [recoveryCodes, setRecoveryCodes] = useState(null); // shown exactly once
  const [code, setCode] = useState('');
  const [disablePin, setDisablePin] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = () => {
    api.mfaStatus().then(setStatus).catch(() => setStatus({ enabled: false, pending: false }));
  };

  useEffect(() => { loadStatus(); }, []);

  const startEnroll = async () => {
    setErr(''); setMsg(''); setBusy(true);
    try {
      const res = await api.mfaEnroll();
      setEnroll(res);
      setCode('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmEnroll = async (e) => {
    e.preventDefault();
    setErr(''); setMsg(''); setBusy(true);
    try {
      await api.mfaEnable(code);
      setMsg('Two-factor authentication is now on. You will need a code at every sign-in.');
      setEnroll(null);
      loadStatus();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const disable = async (e) => {
    e.preventDefault();
    setErr(''); setMsg(''); setBusy(true);
    try {
      await api.mfaDisable(disablePin);
      setMsg('Two-factor authentication is off.');
      setDisablePin('');
      loadStatus();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="card-head"><span className="card-title"><ShieldCheck size={15} style={{ verticalAlign: -2 }} /> Two-factor authentication</span></div>
      <div className="card-body">
        {msg && <div className="login-hint" style={{ background: 'var(--green-soft)', borderColor: 'var(--green)', color: 'var(--green)', marginBottom: 14 }}>
          <CheckCircle2 size={14} style={{ verticalAlign: -2 }} /> {msg}
        </div>}
        {err && <div className="login-error" style={{ marginBottom: 14 }}><AlertCircle size={14} style={{ verticalAlign: -2 }} /> {err}</div>}

        {!status ? (
          <div className="muted">Loading…</div>
        ) : recoveryCodes ? (
          <>
            <div className="login-hint" style={{ background: 'var(--amber-soft, #fef3c7)', borderColor: 'var(--amber, #d97706)', color: 'var(--amber, #d97706)', marginBottom: 14 }}>
              <strong>Save these recovery codes now — they are shown only once.</strong> Each signs you in instead of the 6-digit code, once.
            </div>
            <ul style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, listStyle: 'none', padding: 0, margin: '0 0 14px', fontFamily: 'monospace', fontSize: 15 }}>
              {recoveryCodes.map((c) => <li key={c} style={{ background: 'var(--accent-soft)', borderRadius: 6, padding: '6px 10px', textAlign: 'center' }}>{c}</li>)}
            </ul>
            <div className="flex gap-8">
              <button className="btn btn-primary" onClick={() => { navigator.clipboard?.writeText(recoveryCodes.join('\n')).catch(() => {}); setMsg('Recovery codes copied to clipboard.'); }}>Copy all</button>
              <button className="btn" onClick={() => setRecoveryCodes(null)}>Done — I saved them</button>
            </div>
          </>
        ) : status.enabled ? (
          <>
            <div className="login-hint" style={{ marginBottom: 14 }}>
              <Smartphone size={12} style={{ verticalAlign: -2 }} /> <strong>2FA is ON.</strong> Sign-ins require your PIN plus the 6-digit code from your authenticator app.
              {typeof status.recovery_remaining === 'number' && <> Recovery codes left: <strong>{status.recovery_remaining}</strong> / 8.</>}
            </div>
            <div className="flex gap-8" style={{ marginBottom: 14 }}>
              <button className="btn btn-sm" disabled={busy} onClick={async () => {
                setBusy(true); setErr(''); setMsg('');
                try { const res = await api.mfaRegenerateRecoveryCodes(); setRecoveryCodes(res.recovery_codes || []); } catch (e) { setErr(e.message); } finally { setBusy(false); }
              }}>Regenerate recovery codes</button>
            </div>
            <form onSubmit={disable}>
              <div className="field">
                <label>Current PIN (to disable 2FA)</label>
                <input className="input" type="password" inputMode="numeric" placeholder="Your PIN" value={disablePin} onChange={(e) => setDisablePin(e.target.value)} />
              </div>
              <button className="btn btn-danger" type="submit" disabled={busy || !disablePin}>{busy ? 'Working…' : 'Disable 2FA'}</button>
            </form>
          </>
        ) : enroll ? (
          <>
            <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
              Scan this QR code with any TOTP authenticator (Google Authenticator, Authy, 1Password…), or enter the secret manually.
              Then confirm with a live code — 2FA activates only after this check passes.
            </p>
            <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
              {enroll.qr
                ? <img alt="2FA QR code" width="150" height="150" style={{ borderRadius: 8, background: '#fff', padding: 8 }} src={enroll.qr} />
                : <QrCode size={96} className="muted" />}
              <div>
                <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>Secret (manual entry)</div>
                <code style={{ fontFamily: 'monospace', fontSize: 15, wordBreak: 'break-all', userSelect: 'all' }}>{enroll.secret}</code>
                <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>This secret is shown only until you confirm — save it now.</div>
              </div>
            </div>
            <form onSubmit={confirmEnroll}>
              <div className="field">
                <label>6-digit code from the app</label>
                <input className="input" style={{ maxWidth: 200, letterSpacing: 5 }} inputMode="numeric" maxLength={6} placeholder="······" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
              </div>
              <div className="flex gap-8">
                <button className="btn btn-primary" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Confirm & enable'}</button>
                <button type="button" className="btn btn-ghost" onClick={() => setEnroll(null)}>Cancel</button>
              </div>
            </form>
          </>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
              Add a second factor at sign-in. Even if your PIN leaks, nobody gets in without the authenticator app on your phone.
            </p>
            <button className="btn btn-primary" onClick={startEnroll} disabled={busy}>{busy ? 'Generating…' : 'Enable 2FA'}</button>
          </>
        )}

        <div className="login-hint" style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span><LogOut size={12} style={{ verticalAlign: -2 }} /> Signed in elsewhere you don't recognize? Revoke every outstanding session for your account.</span>
          <button className="btn btn-sm btn-danger" onClick={async () => { if (window.confirm('Sign out of ALL sessions, including this one? You will need to sign in again.')) await logoutAll(); }}>
            Sign out everywhere
          </button>
        </div>
      </div>
    </div>
  );
}
