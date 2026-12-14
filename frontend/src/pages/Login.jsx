import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, KeyRound, UserCircle2, ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth';
import Logo from '../components/Logo';

const SPECIMEN = [
  { stage: '#fbbf24', name: 'Vertex Media — Q1 renewal', val: '₹48,000', tag: 'Proposal' },
  { stage: '#818cf8', name: 'Bright Solutions — onboarding', val: '₹96,500', tag: 'Qualified' },
  { stage: '#60a5fa', name: 'Nova Retail — new workspace', val: '₹32,000', tag: 'Contacted' },
];

export default function Login() {
  const { login, completeMfaLogin } = useAuth();
  const navigate = useNavigate();
  const [employeeId, setEmployeeId] = useState('');
  const [pin, setPin] = useState('');
  const [mfaToken, setMfaToken] = useState(null); // short-lived challenge; code entry shown next
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!employeeId.trim() || !pin.trim()) {
      setError('Please enter your employee ID and PIN.');
      return;
    }
    setLoading(true);
    try {
      const res = await login(employeeId.trim(), pin);
      if (res && res.mfa_required) {
        setMfaToken(res.mfa_token);
        setCode('');
        return;
      }
      navigate('/');
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const submitMfa = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setLoading(true);
    try {
      await completeMfaLogin(mfaToken, code);
      navigate('/');
    } catch (err) {
      setError(err.message || 'Invalid code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      {/* Left — editorial poster */}
      <aside className="login-poster">
        <div className="poster-brand">
          <Logo size={30} />
          <span>OFFICE&nbsp;CRM</span>
        </div>

        <div>
          <div className="poster-eyebrow">INTERNAL SALES WORKSPACE</div>
          <h1 className="poster-headline">The office,<br />on one page.</h1>
          <p className="poster-sub">
            Contacts, pipeline, tasks and team chat — one sign-in for the whole office.
            Everyone works off the same client book, so nothing falls through.
          </p>
        </div>

        <div className="poster-specimen" aria-hidden="true">
          <div className="specimen-label"><span><span className="specimen-dot" />PIPELINE — LIVE VIEW</span><span>Q4</span></div>
          {SPECIMEN.map((row) => (
            <div className="specimen-row" key={row.name}>
              <span className="specimen-stage" style={{ background: row.stage }} />
              <span className="specimen-name">{row.name}</span>
              <span className="specimen-tag">{row.tag}</span>
              <span className="specimen-val">{row.val}</span>
            </div>
          ))}
        </div>

        <div className="poster-foot">
          <span><strong>ID + PIN</strong> issued by your admin</span>
          <span>·</span>
          <span>Role-based access</span>
          <span>·</span>
          <span>Owner-only controls</span>
        </div>
      </aside>

      {/* Right — sign in */}
      <main className="login-panel">
        <div className="login-card">
          <div className="login-brand">
            <Logo size={40} />
            <div>
              <h1>Sign in</h1>
              <div className="lb-sub">to your Office CRM workspace</div>
            </div>
          </div>

          {error && <div className="login-error">{error}</div>}

          {!mfaToken && (
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="eid">Employee ID</label>
              <div className="row-search" style={{ height: 43 }}>
                <UserCircle2 size={17} className="search-icon" />
                <input
                  id="eid"
                  className="input"
                  style={{ border: 'none', padding: 0, height: 'auto', background: 'transparent' }}
                  placeholder="e.g. EMP001"
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  autoFocus
                  autoComplete="username"
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="pin">PIN</label>
              <div className="row-search" style={{ height: 43 }}>
                <KeyRound size={17} className="search-icon" />
                <input
                  id="pin"
                  className="input"
                  style={{ border: 'none', padding: 0, height: 'auto', background: 'transparent' }}
                  type="password"
                  inputMode="numeric"
                  placeholder="Your 4–8 digit PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
            </div>

            <button className="btn btn-primary" type="submit" style={{ width: '100%', justifyContent: 'center', height: 44, fontSize: 14.5 }} disabled={loading}>
              {loading ? 'Signing you in…' : <>Sign in <ArrowRight size={16} /></>}
            </button>
          </form>
          )}

          {mfaToken && (
          <form onSubmit={submitMfa}>
            <div className="field">
              <label htmlFor="mfa-code">Authentication code</label>
              <div className="row-search" style={{ height: 43 }}>
                <ShieldCheck size={17} className="search-icon" />
                <input
                  id="mfa-code"
                  className="input"
                  style={{ border: 'none', padding: 0, height: 'auto', background: 'transparent', letterSpacing: 6, fontSize: 18 }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="······"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoFocus
                />
              </div>
              <div className="login-foot" style={{ marginTop: 8, textAlign: 'left' }}>Enter the 6-digit code from your authenticator app.</div>
            </div>
            <button className="btn btn-primary" type="submit" style={{ width: '100%', justifyContent: 'center', height: 44, fontSize: 14.5 }} disabled={loading}>
              {loading ? 'Verifying…' : <>Verify & sign in <ArrowRight size={16} /></>}
            </button>
            <button type="button" className="btn btn-ghost" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
              onClick={() => { setMfaToken(null); setCode(''); setError(''); }}>
              ← Back to sign in
            </button>
          </form>
          )}

          <div className="login-hint">
            <div className="hint-title">Demo access</div>
            <div className="hint-row"><span>Workspace owner</span><code>ADM001 · 0000</code></div>
            <div className="hint-row"><span>Team member</span><code>EMP001 · 1234</code></div>
          </div>

          <div className="login-foot">Your administrator creates employee IDs and issues PINs.</div>
        </div>
      </main>
    </div>
  );
}
