import React, { useEffect, useState, useCallback } from 'react';
import {
  RefreshCw, Percent, CircleDollarSign, Trophy, CheckSquare, AlertCircle,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { StatCard, Avatar, Badge, Skeleton } from '../components/ui';
import { formatMoney } from '../utils';

const STAGE_ORDER = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const STAGE_COLOR = {
  new: '#a3a3ad', contacted: '#60a5fa', qualified: '#818cf8',
  proposal: '#fbbf24', won: '#34d399', lost: '#fb7185',
};

function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleString('en-US', { month: 'short', year: '2-digit' });
}

export default function Reports() {
  const { employee } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState({ from: '', to: '' });

  const load = useCallback(async (range) => {
    const r = range || applied;
    setLoading(true);
    setError('');
    try {
      setData(await api.reports(r.from || undefined, r.to || undefined));
    } catch (err) {
      setError(err.message || 'Could not load reports.');
    } finally {
      setLoading(false);
    }
  }, [applied]);

  useEffect(() => { load({ from: '', to: '' }); }, []); // eslint-disable-line

  const applyRange = () => {
    if (from && to && from > to) { setError('"From" must be on or before "To".'); return; }
    const r = { from, to };
    setApplied(r);
    load(r);
  };
  const clearRange = () => {
    setFrom(''); setTo(''); setApplied({ from: '', to: '' }); load({ from: '', to: '' });
  };

  if (loading && !data) {
    return (
      <div className="page">
        <div className="section-bar">
          <div>
            <h2>Sales &amp; team analytics</h2>
            <div className="muted">Crunching the workspace numbers…</div>
          </div>
        </div>
        <div className="dash-grid">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={96} radius={10} />)}
        </div>
        <div className="dash-cols">
          <Skeleton height={260} radius={10} />
          <Skeleton height={260} radius={10} />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page">
        <div className="login-error">{error}</div>
        <button className="btn btn-primary" onClick={load}><RefreshCw size={15} /> Retry</button>
      </div>
    );
  }

  const { funnel, winRate, revenueWon, avgWonDeal, monthly, byRep, tasksSummary } = data;
  const stageOf = (stage) => funnel.find((r) => r.stage === stage) || { c: 0, value: 0 };
  const maxCount = Math.max(1, ...funnel.map((r) => r.c));
  const maxMonth = Math.max(1, ...monthly.map((r) => r.value));

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Sales &amp; team analytics</h2>
          <div className="muted">Win rate, funnel, revenue trend and rep performance — across the office.</div>
        </div>
        <div className="row-actions" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="muted" style={{ fontSize: 12 }} htmlFor="rep-from">From</label>
          <input id="rep-from" className="input" type="date" style={{ height: 34 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <label className="muted" style={{ fontSize: 12 }} htmlFor="rep-to">To</label>
          <input id="rep-to" className="input" type="date" style={{ height: 34 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
          <button className="btn btn-sm" onClick={applyRange}>Apply</button>
          {(applied.from || applied.to) && <button className="btn btn-sm btn-ghost" onClick={clearRange}>All time</button>}
          <button className="btn" onClick={() => load()} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin-icon' : undefined} /> Refresh
          </button>
        </div>
      </div>
      {(applied.from || applied.to) && (
        <div className="notice" role="status" style={{ marginBottom: 12 }}>
          Win rate, revenue, monthly chart and rep totals reflect <strong>{applied.from || '…'} → {applied.to || '…'}</strong>. Funnel &amp; task health stay all-time.
        </div>
      )}

      {/* KPI row */}
      <div className="dash-grid">
        <StatCard label="Win rate (deals)" value={winRate.byCount === null ? '—' : `${winRate.byCount}%`} icon={Percent} tone="purple"
          sub={`${winRate.wonDeals} won · ${winRate.lostDeals} lost`} />
        <StatCard label="Win rate (value)" value={winRate.byValue === null ? '—' : `${winRate.byValue}%`} icon={Trophy} tone="green"
          sub="of closed revenue" />
        <StatCard label="Avg won deal" value={formatMoney(avgWonDeal)} icon={CircleDollarSign} tone="blue"
          sub="per closed-won deal" />
        <StatCard label="Task completion" value={tasksSummary.completionRate === null ? '—' : `${tasksSummary.completionRate}%`} icon={CheckSquare} tone="amber"
          sub={`${tasksSummary.done} of ${tasksSummary.open + tasksSummary.inProgress + tasksSummary.done} tasks done`} />
      </div>

      {/* Funnel + monthly revenue */}
      <div className="dash-cols">
        <div className="card">
          <div className="card-head"><span className="card-title">Deal funnel</span><span className="muted" style={{ fontSize: 12 }}>{formatMoney(revenueWon)} won{applied.from || applied.to ? ' in range' : ' all-time'}</span></div>
          <div className="card-body">
            <div className="bars">
              {STAGE_ORDER.map((stage) => {
                const row = stageOf(stage);
                return (
                  <div className="bar-row" key={stage}>
                    <span>{stage} <small className="muted">({row.c})</small></span>
                    <span className="bar-track">
                      <span className="bar-fill" style={{ width: `${(row.c / maxCount) * 100}%`, background: STAGE_COLOR[stage] }} />
                    </span>
                    <span className="bar-val">{formatMoney(row.value)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><span className="card-title">{applied.from || applied.to ? 'Revenue — selected range' : 'Revenue — last 6 months'}</span></div>
          <div className="card-body">
            {monthly.every((m) => m.value === 0 && m.c === 0) ? (
              <div className="muted" style={{ fontSize: 13 }}>No closed-won deals with close dates in the last 6 months.</div>
            ) : (
              <div className="month-chart">
                {monthly.map((m) => (
                  <div className="month-col" key={m.month} title={`${m.month} · ${formatMoney(m.value)} (${m.c} deals)`}>
                    <div className="month-bar-wrap">
                      <div className="month-bar" style={{ height: `${Math.max(6, Math.round((m.value / maxMonth) * 100))}%` }} />
                    </div>
                    <div className="month-val">{formatMoney(m.value)}</div>
                    <div className="month-label">{monthLabel(m.month)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Task health */}
      <div className="tasks-health">
        <div className="health-chip"><span className="health-num">{tasksSummary.open}</span><span className="health-label">Open</span></div>
        <div className="health-chip"><span className="health-num">{tasksSummary.inProgress}</span><span className="health-label">In progress</span></div>
        <div className="health-chip"><span className="health-num ok">{tasksSummary.done}</span><span className="health-label">Done</span></div>
        <div className="health-chip"><span className="health-num danger"><AlertCircle size={19} /> {tasksSummary.overdue}</span><span className="health-label">Overdue</span></div>
      </div>

      {/* Rep leaderboard */}
      <div className="card mt-16">
        <div className="card-head"><span className="card-title">Rep leaderboard — all time</span><span className="muted" style={{ fontSize: 12 }}>sorted by won revenue</span></div>
        <div className="table-wrap" style={{ border: 'none', boxShadow: 'none', borderRadius: 0 }}>
          <table className="table">
            <thead>
              <tr>
                <th>#</th><th>Member</th><th>Won deals</th><th>Won revenue</th><th>Open deals</th><th>Open tasks</th><th>Done tasks</th>
              </tr>
            </thead>
            <tbody>
              {byRep.map((r, i) => (
                <tr key={r.id}>
                  <td><span className={`score-rank${i === 0 ? ' top' : ''}`}>{i + 1}</span></td>
                  <td>
                    <span className="score-member">
                      <Avatar name={r.name} size={30} />
                      <span className="score-meta"><strong>{r.name}</strong><small>{r.role === 'admin' ? 'Owner' : r.employee_id}</small></span>
                    </span>
                  </td>
                  <td>{r.wonDeals}</td>
                  <td><strong>{formatMoney(r.wonValue)}</strong></td>
                  <td>{r.openDeals}</td>
                  <td>{r.openTasks}</td>
                  <td>{r.doneTasks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
