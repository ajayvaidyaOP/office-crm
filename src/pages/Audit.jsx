import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Skeleton, EmptyState } from '../components/ui';
import { clockTime } from '../utils';

export default function Audit() {
  const { employee } = useAuth();
  const isAdmin = employee?.role === 'admin';
  const [entries, setEntries] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.auditLog(50, null, action.trim());
      setEntries(res.entries || []);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err.message || 'Could not load the audit log.');
      setEntries([]);
      setNextCursor(null);
    } finally {
      setLoading(false);
    }
  }, [action]);

  useEffect(() => { if (isAdmin) load(); else setLoading(false); }, [isAdmin, load]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.auditLog(50, nextCursor, action.trim());
      setEntries((prev) => [...prev, ...(res.entries || [])]);
      setNextCursor(res.nextCursor || null);
    } finally {
      setLoadingMore(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="page">
        <EmptyState icon={ShieldAlert} title="Admins only" hint="The audit log records who changed what. Ask a workspace admin if you need access." />
      </div>
    );
  }

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Audit log</h2>
          <div className="muted">Immutable record of changes across the workspace — newest first.</div>
        </div>
        <div className="row-actions">
          <input
            className="input"
            style={{ width: 220, height: 34 }}
            placeholder="Filter action e.g. deal.update"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
            aria-label="Filter by action"
          />
          <button className="btn btn-sm" onClick={load} disabled={loading} title="Refresh">
            <RefreshCw size={14} className={loading ? 'spin-icon' : undefined} />
          </button>
        </div>
      </div>

      {error && <div className="login-error" role="alert">{error}</div>}

      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={44} radius={8} />)}
            </div>
          ) : entries.length === 0 ? (
            <EmptyState icon={ShieldAlert} title="No audit entries" hint="Nothing matches that filter yet — actions appear here as the team works." />
          ) : (
            <table className="audit-table">
              <thead>
                <tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="audit-when" title={e.created_at}>{clockTime(e.created_at)}</td>
                    <td>{e.actor_name || '—'}</td>
                    <td><code className="audit-action">{e.action}</code></td>
                    <td>{e.entity_type ? `${e.entity_type}${e.entity_id ? ` #${e.entity_id}` : ''}` : '—'}</td>
                    <td className="audit-detail">{e.detail || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {nextCursor && !loading && (
        <div className="load-more-wrap">
          <button className="btn btn-sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load older entries'}
          </button>
        </div>
      )}
    </div>
  );
}
