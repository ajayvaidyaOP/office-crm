import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronLeft, ChevronRight, CalendarDays, RefreshCw, Flag, Briefcase, CheckSquare, Plus, Rss, Check,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Spinner, Badge, PRIORITY_TONE, DEAL_TONE, EmptyState } from '../components/ui';
import { formatMoney, formatDate } from '../utils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dateKey(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDay(value) {
  if (!value) return null;
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/** Build the 6×7 grid (weeks start on Monday) covering `cursor`'s month. */
function monthGrid(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // days since Monday
  const start = new Date(first);
  start.setDate(1 - offset);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push(d);
  }
  return cells;
}

export default function Calendar() {
  const { employee } = useAuth();
  const isViewer = employee?.role === 'viewer';
  const navigate = useNavigate();
  const todayKey = dateKey(new Date());

  const [cursor, setCursor] = useState(() => new Date());
  const [selectedKey, setSelectedKey] = useState(todayKey);
  const [scope, setScope] = useState('all'); // 'all' | 'mine' — tasks
  const [showTasks, setShowTasks] = useState(true);
  const [showDeals, setShowDeals] = useState(true);
  const [tasks, setTasks] = useState([]);
  const [deals, setDeals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dropKey, setDropKey] = useState(null);
  const [icsState, setIcsState] = useState(''); // '' | 'copied' | 'error'

  // Rotate + copy a personal feed URL, then open the feed in a new tab as an
  // .ics download. Same token powers "Subscribe from web" in Google/Outlook.
  const copyIcsFeed = async () => {
    try {
      const { token } = await api.icsToken();
      const url = `${window.location.origin}/api/calendar.ics?token=${token}`;
      try {
        await navigator.clipboard.writeText(url);
        setIcsState('copied');
      } catch (_) {
        window.prompt('Copy your calendar feed URL (it includes a secret token — treat it like a password):', url);
        setIcsState('copied');
      }
      setTimeout(() => setIcsState(''), 2500);
    } catch (err) {
      setIcsState('error');
      setTimeout(() => setIcsState(''), 2500);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = scope === 'mine' ? { assignee: employee.id } : {};
      const [t, d] = await Promise.all([api.listTasks(params), api.listDeals()]);
      setTasks(t.tasks || []);
      setDeals(d.deals || []);
    } catch (err) {
      setError(err.message || 'Could not load calendar data.');
    } finally {
      setLoading(false);
    }
  }, [scope, employee.id]);

  useEffect(() => { load(); }, [load]);

  // Bucket events into days.
  const eventsByDay = useMemo(() => {
    const map = {};
    const push = (key, event) => {
      if (!map[key]) map[key] = [];
      map[key].push(event);
    };
    if (showTasks) {
      for (const t of tasks) {
        const d = parseDay(t.due_date);
        if (!d) continue;
        push(dateKey(d), {
          id: `t-${t.id}`, kind: 'task', title: t.title, status: t.status,
          priority: t.priority, raw: t,
        });
      }
    }
    if (showDeals) {
      for (const dl of deals) {
        const d = parseDay(dl.close_date);
        if (!d) continue;
        push(dateKey(d), {
          id: `d-${dl.id}`, kind: 'deal', title: dl.title, status: dl.stage,
          amount: dl.amount, currency: dl.currency, raw: dl,
        });
      }
    }
    // Deals first (money), then tasks by priority weight
    const weight = { urgent: 0, high: 1, normal: 2, low: 3 };
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'deal' ? -1 : 1;
        if (a.kind === 'task') return (weight[a.priority] ?? 2) - (weight[b.priority] ?? 2);
        return 0;
      });
    }
    return map;
  }, [tasks, deals, showTasks, showDeals]);

  const cells = useMemo(() => monthGrid(cursor), [cursor]);
  const selectedEvents = eventsByDay[selectedKey] || [];
  const selectedDate = parseDay(selectedKey);
  const monthLabel = `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;

  const shiftMonth = (delta) => {
    setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1));
  };
  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelectedKey(dateKey(now));
  };

  const openEvent = (ev) => {
    navigate(ev.kind === 'task' ? '/tasks' : '/pipeline');
  };

  // Drag an event pill onto another day to reschedule it.
  const onDragStart = (e, ev) => {
    if (isViewer) { e.preventDefault(); return; }
    e.dataTransfer.setData('application/x-crm-event', JSON.stringify({ kind: ev.kind, id: ev.raw.id }));
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDropOnCell = async (e, key) => {
    e.preventDefault();
    setDropKey(null);
    if (isViewer) return;
    let payload = null;
    try {
      payload = JSON.parse(e.dataTransfer.getData('application/x-crm-event') || 'null');
    } catch (_) { /* bad payload */ }
    if (!payload) return;
    try {
      if (payload.kind === 'task') {
        setTasks((prev) => prev.map((t) => (t.id === payload.id ? { ...t, due_date: key } : t)));
        await api.updateTask(payload.id, { due_date: key });
      } else {
        setDeals((prev) => prev.map((d) => (d.id === payload.id ? { ...d, close_date: key } : d)));
        await api.updateDeal(payload.id, { close_date: key });
      }
    } catch (err) {
      setError(err.message || 'Could not reschedule.');
      await load();
    }
  };

  return (
    <div className="page">
      <div className="section-bar">
        <div>
          <h2>Calendar</h2>
          <div className="muted">Task due dates and deal close dates — the month at a glance.</div>
        </div>
        <div className="row-actions">
          <div className="cal-toggles" role="group" aria-label="Show on calendar">
            <button className={`cal-chip${showTasks ? ' on' : ''}`} onClick={() => setShowTasks((v) => !v)}>
              <CheckSquare size={13} /> Tasks
            </button>
            <button className={`cal-chip${showDeals ? ' on' : ''}`} onClick={() => setShowDeals((v) => !v)}>
              <Briefcase size={13} /> Deals
            </button>
            <select className="input" style={{ width: 132, height: 32 }} value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Task scope">
              <option value="all">All team tasks</option>
              <option value="mine">My tasks only</option>
            </select>
            <button className="btn btn-sm" onClick={load} disabled={loading} title="Refresh"><RefreshCw size={14} className={loading ? 'spin-icon' : undefined} /></button>
            <button
              className="btn btn-sm"
              onClick={copyIcsFeed}
              title="Get a private iCal feed URL (tasks + deal close dates) to subscribe in Google Calendar or Outlook — the token is shown once per click"
            >
              {icsState === 'copied' ? <Check size={14} /> : <Rss size={14} />} {icsState === 'copied' ? 'Feed URL copied' : icsState === 'error' ? 'Could not create feed' : 'Subscribe (.ics)'}
            </button>
          </div>
        </div>
      </div>

      {error && <div className="login-error" role="alert">{error}</div>}

      <div className="cal-layout">
        <div className="card cal-card">
          <div className="cal-nav">
            <button className="icon-btn" onClick={() => shiftMonth(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
            <div className="cal-month">{monthLabel}</div>
            <button className="icon-btn" onClick={() => shiftMonth(1)} aria-label="Next month"><ChevronRight size={18} /></button>
            <button className="btn btn-sm" onClick={goToday} style={{ marginLeft: 8 }}>Today</button>
          </div>

          <div className="cal-weekdays">
            {WEEKDAYS.map((w) => <div key={w} className="cal-weekday">{w}</div>)}
          </div>

          {loading ? (
            <div style={{ padding: 40 }}><Spinner size={28} /></div>
          ) : (
            <div className="cal-grid">
              {cells.map((d) => {
                const key = dateKey(d);
                const inMonth = d.getMonth() === cursor.getMonth();
                const isToday = key === todayKey;
                const isSelected = key === selectedKey;
                const events = eventsByDay[key] || [];
                const shown = events.slice(0, 3);
                return (
                  <button
                    key={key}
                    type="button"
                    className={`cal-cell${inMonth ? '' : ' out'}${isToday ? ' today' : ''}${isSelected ? ' selected' : ''}${dropKey === key ? ' drop-target' : ''}`}
                    onClick={() => setSelectedKey(key)}
                    onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropKey(key); }}
                    onDragLeave={() => setDropKey((s) => (s === key ? null : s))}
                    onDrop={(e) => onDropOnCell(e, key)}
                  >
                    <span className="cal-daynum">{d.getDate()}</span>
                    <span className="cal-events">
                      {shown.map((ev) => (
                        <span
                          key={ev.id}
                          className={`cal-event kind-${ev.kind}${ev.kind === 'task' && ev.status === 'done' ? ' done' : ''}${ev.kind === 'task' && ev.status !== 'done' && key < todayKey ? ' overdue' : ''} draggable`}
                          title={`${ev.title} — drag to another day to reschedule`}
                          draggable={!isViewer}
                          onDragStart={(e) => onDragStart(e, ev)}
                        >
                          {ev.title}
                        </span>
                      ))}
                      {events.length > shown.length && (
                        <span className="cal-more">+{events.length - shown.length} more</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="card cal-agenda">
          <div className="card-head">
            <span className="card-title"><CalendarDays size={15} /> Agenda — {selectedDate ? formatDate(selectedKey) : ''}</span>
            <span className="row-actions" style={{ alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12 }}>{selectedEvents.length} item{selectedEvents.length === 1 ? '' : 's'}</span>
              {!isViewer && (
                <button className="btn btn-sm" onClick={() => navigate(`/tasks?new=1&due=${selectedKey}`)} title="Create a task due on this day"><Plus size={13} /> Task</button>
              )}
            </span>
          </div>
          <div className="card-body cal-agenda-body">
            {selectedEvents.length === 0 ? (
              <EmptyState title="Nothing scheduled" hint="No task due dates or deal close dates on this day." />
            ) : (
              selectedEvents.map((ev) => (
                <button key={ev.id} className="agenda-item" onClick={() => openEvent(ev)}>
                  <span className={`agenda-ic kind-${ev.kind}`}>
                    {ev.kind === 'task' ? <Flag size={14} /> : <Briefcase size={14} />}
                  </span>
                  <span className="agenda-main">
                    <span className="agenda-title">{ev.title}</span>
                    <span className="agenda-sub">
                      {ev.kind === 'task' ? (
                        <>
                          Task · <Badge tone={PRIORITY_TONE[ev.priority] || 'gray'}>{ev.priority}</Badge>
                          {ev.status === 'done' ? ' · done' : ''}
                        </>
                      ) : (
                        <>Deal · {formatMoney(ev.amount, ev.currency)} · <Badge tone={DEAL_TONE[ev.status] || 'gray'}>{ev.status}</Badge></>
                      )}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
