import React, { useEffect, useState } from 'react';
import { Activity as ActivityIcon, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Avatar, Spinner, EmptyState } from '../components/ui';
import { timeAgo, formatDateTime } from '../utils';

const TYPE_ICON = {
  login: '🔐', contact: '👤', deal: '💼', task: '✅', employee: '🧑‍💼', message: '💬', system: '⚙️',
};

export default function Activity() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);

  useEffect(() => {
    let alive = true;
    api.activity(50)
      .then((d) => {
        if (!alive) return;
        setItems(d.activities);
        setNextCursor(d.nextCursor || null);
      })
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const d = await api.activity(50, nextCursor);
      setItems((prev) => [...prev, ...d.activities]);
      setNextCursor(d.nextCursor || null);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Activity</h2>
          <div className="muted">A live feed of everything happening in your workspace.</div>
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          {loading ? <Spinner size={26} /> : items.length === 0 ? (
            <EmptyState icon={ActivityIcon} title="No activity yet" hint="Actions across the CRM will appear here." />
          ) : (
            <div className="feed">
              {items.map((a) => (
                <div className="feed-item" key={a.id}>
                  <span className="feed-dot" style={{ fontSize: 14 }}>{TYPE_ICON[a.type] || '•'}</span>
                  <div style={{ flex: 1 }}>
                    <div className="feed-text">{a.message}</div>
                    <div className="feed-time" title={formatDateTime(a.created_at)}>
                      {a.employee_name ? `${a.employee_name} · ` : ''}{timeAgo(a.created_at)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {nextCursor && !loading && (
            <div className="load-more-wrap" style={{ borderTop: 'none' }}>
              <button className="btn btn-sm" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load older activity'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
