import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, UserPlus, UserCog, TrendingUp, CheckSquare, DollarSign, Briefcase,
  ArrowRight, Activity as ActivityIcon, Trophy, AlertCircle, Crown,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { StatCard, Spinner, Badge, Avatar, TASK_TONE } from '../components/ui';
import { formatMoney, timeAgo } from '../utils';

const STAGE_ORDER = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const STAGE_COLOR = {
  new: '#9aa0b8', contacted: '#3aa0e0', qualified: '#7b83eb',
  proposal: '#e0a83b', won: '#2ec973', lost: '#e05b73',
};

export default function Dashboard() {
  const { employee } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api.dashboard().then((d) => { if (alive) setData(d); }).catch(() => {}).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  if (loading || !data) {
    return <div className="page"><Spinner size={30} /></div>;
  }

  const { stats, myTasks, byStage, byStatus, activity, myStats, team } = data;
  const isOwner = employee?.role === 'admin';
  const firstName = (employee?.name || 'there').split(' ')[0];
  const maxStage = Math.max(1, ...byStage.map((s) => s.value));
  const maxStatus = Math.max(1, ...byStatus.map((s) => s.c));
  const topWon = Math.max(1, ...(team || []).map((t) => t.wonValue));

  return (
    <div className="page">
      {/* ------------------------- Heading bar ------------------------- */}
      <div className="section-bar">
        <div>
          <h2 className="grad-text">
            {isOwner ? 'Company overview' : `Welcome back, ${firstName}`}
          </h2>
          <div className="muted">
            {isOwner
              ? 'Every number that matters, across the whole office.'
              : 'Your day at a glance — tasks, deals and team momentum.'}
          </div>
        </div>
        {isOwner ? (
          <button className="btn btn-primary" onClick={() => navigate('/team')}>
            <UserCog size={16} /> Manage team
          </button>
        ) : (
          <button className="btn btn-primary" onClick={() => navigate('/contacts')}>
            <UserPlus size={16} /> New contact
          </button>
        )}
      </div>

      {/* ------------------------- KPI row ------------------------- */}
      {isOwner ? (
        <div className="dash-grid">
          <StatCard label="Contacts" value={stats.totalContacts} icon={Users} tone="purple"
            sub={`${stats.activeLeads} active leads`} />
          <StatCard label="Open deals" value={stats.openDeals} icon={Briefcase} tone="blue"
            sub={`${formatMoney(stats.pipelineValue)} in pipeline`} />
          <StatCard label="Open tasks" value={stats.openTasks} icon={CheckSquare} tone="amber"
            sub="across the whole team" />
          <StatCard label="Revenue won" value={formatMoney(stats.revenueWon)} icon={DollarSign} tone="green"
            sub="closed deals, all time" />
        </div>
      ) : (
        <div className="dash-grid">
          <StatCard label="My open tasks" value={myStats?.openTasks ?? 0} icon={CheckSquare} tone="amber"
            sub={myStats?.overdue > 0 ? `${myStats.overdue} overdue — needs attention` : 'nothing overdue'} />
          <StatCard label="My open deals" value={myStats?.openDeals ?? 0} icon={Briefcase} tone="blue"
            sub={`${formatMoney(myStats?.pipelineValue || 0)} my pipeline`} />
          <StatCard label="My pipeline" value={formatMoney(myStats?.pipelineValue || 0)} icon={TrendingUp} tone="purple"
            sub="active value in play" />
          <StatCard label="My won revenue" value={formatMoney(myStats?.wonValue || 0)} icon={DollarSign} tone="green"
            sub="my closed deals" />
        </div>
      )}

      {/* ------------------------- Owner: team scoreboard ------------------------- */}
      {isOwner && team && (
        <div className="card mt-16 scoreboard">
          <div className="card-head">
            <span className="card-title"><Crown size={16} className="crown-icon" /> Team scoreboard</span>
            <button className="btn btn-sm btn-ghost" onClick={() => navigate('/team')}>
              Open team manager <ArrowRight size={14} />
            </button>
          </div>
          <div className="card-body">
            <div className="score-head score-row">
              <span>Rank</span><span>Member</span>
              <span className="score-num">Open deals</span>
              <span className="score-num">Open tasks</span>
              <span className="score-num">Won value</span>
            </div>
            {team.map((t, i) => (
              <div className="score-row" key={t.id}>
                <span className={`score-rank${i === 0 ? ' top' : ''}`}>{i + 1}</span>
                <span className="score-member">
                  <Avatar name={t.name} size={32} />
                  <span className="score-meta">
                    <strong>{t.name}</strong>
                    <small>{t.role === 'admin' ? 'Workspace owner' : t.employee_id}</small>
                  </span>
                </span>
                <span className="score-num">{t.openDeals}</span>
                <span className="score-num">{t.openTasks}</span>
                <span className="score-num score-won">
                  <span className="score-bar"><span style={{ width: `${Math.round((t.wonValue / topWon) * 100)}%` }} /></span>
                  {formatMoney(t.wonValue)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ------------------------- Two columns ------------------------- */}
      <div className="dash-cols">
        <div className="card">
          <div className="card-head">
            <span className="card-title">Pipeline by stage</span>
            <button className="btn btn-sm btn-ghost" onClick={() => navigate('/pipeline')}>
              Open <ArrowRight size={14} />
            </button>
          </div>
          <div className="card-body">
            <div className="bars">
              {STAGE_ORDER.map((stage) => {
                const row = byStage.find((s) => s.stage === stage);
                const value = row ? row.value : 0;
                return (
                  <div className="bar-row" key={stage}>
                    <span>{stage}</span>
                    <span className="bar-track">
                      <span className="bar-fill" style={{ width: `${(value / maxStage) * 100}%`, background: `linear-gradient(90deg, ${STAGE_COLOR[stage]}55, ${STAGE_COLOR[stage]})` }} />
                    </span>
                    <span className="bar-val">{formatMoney(value)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><span className="card-title">Contacts by status</span></div>
          <div className="card-body">
            {byStatus.map((s) => (
              <div className="bar-row" key={s.status}>
                <span>{s.status}</span>
                <span className="bar-track">
                  <span className="bar-fill" style={{ width: `${(s.c / maxStatus) * 100}%` }} />
                </span>
                <span className="bar-val">{s.c}</span>
              </div>
            ))}
            <div className="detail-section-title">Your tasks due soon</div>
            {myTasks.length === 0 && <div className="muted" style={{ fontSize: 13 }}>No tasks assigned to you. 🎉</div>}
            {myTasks.map((t) => (
              <div className="task-mini" key={t.id}>
                <span className={`tm-check${t.status === 'done' ? ' done' : ''}`}>✓</span>
                <div>
                  <div className={`tm-title${t.status === 'done' ? ' done' : ''}`}>{t.title}</div>
                  <div className="tm-meta">
                    {t.due_date ? (
                      <>{new Date(`${t.due_date}T00:00:00`) < new Date(new Date().toDateString()) ? <span className="overdue-text"><AlertCircle size={11} style={{ verticalAlign: -1 }} /> Overdue {t.due_date}</span> : `Due ${t.due_date}`}</>
                    ) : 'No due date'}
                    {' · '}<Badge tone={TASK_TONE[t.priority]}>{t.priority}</Badge>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ------------------------- Recent activity ------------------------- */}
      <div className="card mt-16">
        <div className="card-head">
          <span className="card-title">Recent activity</span>
          <button className="btn btn-sm btn-ghost" onClick={() => navigate('/activity')}>
            <ActivityIcon size={14} /> View all
          </button>
        </div>
        <div className="card-body">
          <div className="feed">
            {activity.map((a) => (
              <div className="feed-item" key={a.id}>
                <span className="feed-dot"><ActivityIcon size={15} /></span>
                <div>
                  <div className="feed-text">{a.message}</div>
                  <div className="feed-time">{timeAgo(a.created_at)}{a.employee_name ? ` · ${a.employee_name}` : ''}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
