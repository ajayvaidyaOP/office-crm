import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Search, Plus, Bell, Settings as SettingsIcon, LogOut, CornerDownRight,
  Users, KanbanSquare, CheckSquare, AlertCircle, CalendarClock, MessageSquare, CheckCheck, X,
  Briefcase, Moon, Sun, Trophy,
} from 'lucide-react';
import { useAuth } from '../auth';
import { api } from '../api';
import { useCrmEvent } from '../events';
import { Avatar, Spinner } from './ui';

const TITLES = [
  ['/activity', 'Activity'],
  ['/calendar', 'Calendar'],
  ['/chat', 'Chat'],
  ['/contacts', 'Contacts'],
  ['/pipeline', 'Sales Pipeline'],
  ['/tasks', 'Tasks'],
  ['/reports', 'Reports'],
  ['/team', 'Team'],
  ['/settings', 'Settings'],
  ['/audit', 'Audit log'],
  ['/', 'Overview'],
];

function titleFor(pathname) {
  let best = 'Overview';
  let bestLen = -1;
  for (const [prefix, title] of TITLES) {
    if (prefix === '/') {
      if (pathname === '/') return title;
      continue;
    }
    if (pathname.startsWith(prefix) && prefix.length > bestLen) {
      best = title;
      bestLen = prefix.length;
    }
  }
  return best;
}

export default function TopBar() {
  const { employee, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const title = titleFor(location.pathname);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ contacts: [], deals: [], tasks: [], messages: [] });
  const [searching, setSearching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [notifs, setNotifs] = useState([]);
  const [chatMaxId, setChatMaxId] = useState(0);

  const searchRef = useRef(null);
  const inputRef = useRef(null);
  const menuRef = useRef(null);
  const plusRef = useRef(null);
  const bellRef = useRef(null);

  // Workspace-wide search (contacts, deals, tasks, chat) with debounce.
  const hasResults = results.contacts.length + results.deals.length + results.tasks.length + results.messages.length > 0;
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults({ contacts: [], deals: [], tasks: [], messages: [] });
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    const handle = setTimeout(async () => {
      try {
        const data = await api.search(q);
        setResults({
          contacts: data.contacts || [],
          deals: data.deals || [],
          tasks: data.tasks || [],
          messages: data.messages || [],
        });
      } catch (_) {
        setResults({ contacts: [], deals: [], tasks: [], messages: [] });
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  // Cmd/Ctrl+K focuses the global search — standard for pro workspaces.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Notifications — overdue/due-today tasks, deals closing this week, unread chat.
  // Task/deal alerts can be dismissed per-item (persisted per-browser); the bell
  // should not nag forever about something you've already seen and accepted.
  const readDismissed = () => {
    try { return new Set(JSON.parse(localStorage.getItem('crm_notif_dismissed') || '[]')); } catch (_) { return new Set(); }
  };
  const writeDismissed = (set) => {
    try { localStorage.setItem('crm_notif_dismissed', JSON.stringify([...set].slice(-300))); } catch (_) { /* ignore */ }
  };

  const loadNotifs = useCallback(async () => {
    try {
      const dismissed = readDismissed();
      const today = new Date().toISOString().slice(0, 10);
      const week = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
      const [t, d, m, srv] = await Promise.all([
        api.listTasks({ assignee: employee?.id }).catch(() => ({ tasks: [] })),
        api.listDeals().catch(() => ({ deals: [] })),
        api.chatMessages().catch(() => ({ messages: [] })),
        api.notifications().catch(() => ({ notifications: [], unread: 0 })),
      ]);
      const items = [];
      // Persisted server-side events first — they survive across devices.
      const SERVER_STYLE = {
        task_assigned: { tone: 'amber', icon: CheckSquare },
        deal_won: { tone: 'green', icon: Trophy },
        deal_lost: { tone: 'red', icon: AlertCircle },
      };
      for (const n of srv.notifications || []) {
        if (n.read_at) continue; // read events stay out of the attention panel
        const style = SERVER_STYLE[n.type] || { tone: 'blue', icon: Bell };
        items.push({
          id: `n-${n.id}`, sig: `n-${n.id}`, serverId: n.id,
          tone: style.tone, icon: style.icon, title: n.title,
          sub: n.body || 'Tap to open', to: n.link || '/',
        });
      }
      for (const x of t.tasks || []) {
        if (x.status === 'done' || !x.due_date) continue;
        const sig = `t-${x.id}-${x.due_date}`;
        if (x.due_date < today) {
          items.push({ id: `t-${x.id}`, sig, tone: 'red', icon: AlertCircle, title: `Overdue: ${x.title}`, sub: `Was due ${x.due_date}`, to: '/tasks' });
        } else if (x.due_date === today) {
          items.push({ id: `t-${x.id}`, sig, tone: 'amber', icon: CalendarClock, title: `Due today: ${x.title}`, sub: 'Due today — tap to open Tasks', to: '/tasks' });
        }
      }
      for (const x of d.deals || []) {
        if (['won', 'lost'].includes(x.stage) || !x.close_date) continue;
        if (x.close_date >= today && x.close_date <= week) {
          items.push({ id: `d-${x.id}`, sig: `d-${x.id}-${x.close_date}`, tone: 'blue', icon: KanbanSquare, title: x.title, sub: `Closes ${x.close_date} · stage ${x.stage}`, to: '/pipeline' });
        }
      }
      const seen = Number(localStorage.getItem('crm_chat_seen') || 0);
      const msgs = m.messages || [];
      setChatMaxId(msgs.reduce((acc, msg) => Math.max(acc, msg.id), 0));
      const unread = msgs.filter((msg) => msg.id > seen).length;
      if (unread > 0) {
        items.push({ id: 'chat', sig: null, tone: 'purple', icon: MessageSquare, title: `${unread} unread message${unread === 1 ? '' : 's'}`, sub: 'In #general — tap to open chat', to: '/chat' });
      }
      setNotifs(items.filter((n) => !n.sig || !dismissed.has(n.sig)));
    } catch (_) {
      /* notifications are best-effort */
    }
  }, [employee?.id]);

  const dismissNotif = useCallback((sig) => {
    if (sig.startsWith('n-')) {
      api.dismissNotification(Number(sig.slice(2))).catch(() => {});
      setNotifs((prev) => prev.filter((n) => n.sig !== sig));
      return;
    }
    const dismissed = readDismissed();
    dismissed.add(sig);
    writeDismissed(dismissed);
    setNotifs((prev) => prev.filter((n) => n.sig !== sig));
  }, []);

  const dismissAll = useCallback(() => {
    // Mark all server-side events as read…
    api.markNotificationsRead().catch(() => {});
    // …and dismiss every client-derived alert locally.
    const dismissed = readDismissed();
    for (const n of notifs) if (n.sig && !n.sig.startsWith('n-')) dismissed.add(n.sig);
    writeDismissed(dismissed);
    setNotifs([]);
  }, [notifs]);

  useEffect(() => {
    if (!employee?.id) return undefined;
    loadNotifs();
    const id = setInterval(loadNotifs, 45000);
    return () => clearInterval(id);
  }, [loadNotifs, employee?.id]);

  // Real-time: the server pushes a 'notification' event the moment something
  // actionable lands (task assigned, deal won/lost…) — refresh immediately.
  useCrmEvent('notification', useCallback(() => loadNotifs(), [loadNotifs]));

  const markChatRead = useCallback(() => {
    if (chatMaxId) localStorage.setItem('crm_chat_seen', String(chatMaxId));
    loadNotifs();
    try { window.dispatchEvent(new Event('crm:chat-seen')); } catch (_) { /* ignore */ }
  }, [chatMaxId, loadNotifs]);

  // Refresh instantly when another part of the app (e.g. the Chat page) marks chat read.
  useEffect(() => {
    const onSeen = () => loadNotifs();
    window.addEventListener('crm:chat-seen', onSeen);
    return () => window.removeEventListener('crm:chat-seen', onSeen);
  }, [loadNotifs]);

  // Close popovers on outside click.
  useEffect(() => {
    const onClick = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) {
        setResults({ contacts: [], deals: [], tasks: [], messages: [] });
      }
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
      if (plusRef.current && !plusRef.current.contains(e.target)) setPlusOpen(false);
      if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const clearSearch = () => {
    setResults({ contacts: [], deals: [], tasks: [], messages: [] });
    setQuery('');
  };
  const goToSearchHit = (target) => {
    clearSearch();
    navigate(target);
  };

  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('crm_theme', next); } catch (_) { /* storage blocked */ }
    document.documentElement.dataset.theme = next;
  };

  const goCreate = (path) => {
    setPlusOpen(false);
    navigate(path);
  };

  const goNotif = (item) => {
    setBellOpen(false);
    if (item.id === 'chat') markChatRead();
    if (item.serverId) api.markNotificationsRead(item.serverId).catch(() => {});
    navigate(item.to);
  };

  return (
    <header className="topbar">
      <div className="topbar-title">{title}</div>

      <div className="topbar-search" ref={searchRef}>
        <Search size={16} className="search-icon" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search contacts, deals, tasks, chat…"
          aria-label="Search workspace"
        />
        <kbd className="kbd">⌘K</kbd>
        {searching && <Spinner size={14} />}
        {hasResults && (
          <div className="search-pop" role="listbox">
            {results.contacts.length > 0 && (
              <>
                <div className="search-section-label"><Users size={11} /> Contacts</div>
                {results.contacts.map((c) => (
                  <button key={`c-${c.id}`} className="search-pop-item" onClick={() => goToSearchHit(`/contacts?focus=${c.id}`)}>
                    <Avatar name={c.name} size={26} />
                    <span className="search-pop-text">
                      <strong>{c.name}</strong>
                      <small>{c.company || c.email || '—'}</small>
                    </span>
                    <CornerDownRight size={14} className="search-pop-go" />
                  </button>
                ))}
              </>
            )}
            {results.deals.length > 0 && (
              <>
                <div className="search-section-label"><Briefcase size={11} /> Deals</div>
                {results.deals.map((d) => (
                  <button key={`d-${d.id}`} className="search-pop-item" onClick={() => goToSearchHit('/pipeline')}>
                    <span className="search-pop-ic"><KanbanSquare size={15} /></span>
                    <span className="search-pop-text">
                      <strong>{d.title}</strong>
                      <small>{d.stage} · {d.amount?.toLocaleString?.('en-US') ?? d.amount} {d.currency || ''}</small>
                    </span>
                    <CornerDownRight size={14} className="search-pop-go" />
                  </button>
                ))}
              </>
            )}
            {results.tasks.length > 0 && (
              <>
                <div className="search-section-label"><CheckSquare size={11} /> Tasks</div>
                {results.tasks.map((t) => (
                  <button key={`t-${t.id}`} className="search-pop-item" onClick={() => goToSearchHit('/tasks')}>
                    <span className="search-pop-ic"><CheckSquare size={15} /></span>
                    <span className="search-pop-text">
                      <strong>{t.title}</strong>
                      <small>{t.status}{t.due_date ? ` · due ${t.due_date}` : ''}</small>
                    </span>
                    <CornerDownRight size={14} className="search-pop-go" />
                  </button>
                ))}
              </>
            )}
            {results.messages.length > 0 && (
              <>
                <div className="search-section-label"><MessageSquare size={11} /> Chat</div>
                {results.messages.map((msg) => (
                  <button key={`m-${msg.id}`} className="search-pop-item" onClick={() => goToSearchHit('/chat')}>
                    <span className="search-pop-ic"><MessageSquare size={15} /></span>
                    <span className="search-pop-text">
                      <strong>{(msg.text || '').slice(0, 72)}{(msg.text || '').length > 72 ? '…' : ''}</strong>
                      <small>{msg.employee_name || 'Unknown'}</small>
                    </span>
                    <CornerDownRight size={14} className="search-pop-go" />
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      <div className="topbar-actions">
        {/* Quick create — hidden for read-only viewers */}
        {employee?.role !== 'viewer' && (
        <div className="tb-menu-wrap" ref={plusRef}>
          <button
            className={`tb-icon-btn accent${plusOpen ? ' open' : ''}`}
            onClick={() => { setPlusOpen((v) => !v); setBellOpen(false); setMenuOpen(false); }}
            aria-label="Create new"
            title="Create new"
          >
            <Plus size={19} strokeWidth={2.2} />
          </button>
          {plusOpen && (
            <div className="profile-menu tb-menu" role="menu">
              <div className="tb-menu-label">Create new</div>
              <button className="profile-menu-item" onClick={() => goCreate('/contacts?new=1')}><Users size={16} /> Contact</button>
              <button className="profile-menu-item" onClick={() => goCreate('/pipeline?new=1')}><KanbanSquare size={16} /> Deal</button>
              <button className="profile-menu-item" onClick={() => goCreate('/tasks?new=1')}><CheckSquare size={16} /> Task</button>
            </div>
          )}
        </div>
        )}

        {/* Notifications */}
        <div className="tb-menu-wrap" ref={bellRef}>
          <button
            className={`tb-icon-btn${bellOpen ? ' open' : ''}`}
            onClick={() => { setBellOpen((v) => !v); setPlusOpen(false); setMenuOpen(false); }}
            aria-label="Notifications"
            title="Notifications"
          >
            <Bell size={18} />
            {notifs.length > 0 && <span className="bell-badge">{notifs.length > 9 ? '9+' : notifs.length}</span>}
          </button>
          {bellOpen && (
            <div className="profile-menu notif-panel" role="menu">
              <div className="notif-head">
                <span>Notifications</span>
                <span className="notif-head-actions">
                  <button className="notif-clear" onClick={markChatRead} title="Mark chat messages as read">
                    <CheckCheck size={13} /> Mark chat read
                  </button>
                  <button className="notif-clear" onClick={dismissAll} title="Mark server events read and dismiss all alerts">
                    <X size={13} /> Clear all
                  </button>
                </span>
              </div>
              {notifs.length === 0 ? (
                <div className="notif-empty">All clear — nothing needs your attention.</div>
              ) : (
                notifs.slice(0, 12).map((n) => {
                  const Icon = n.icon;
                  return (
                    <div key={n.id} className="notif-row">
                      <button className="notif-item" onClick={() => goNotif(n)}>
                        <span className={`notif-icon tone-${n.tone}`}><Icon size={15} /></span>
                        <span className="notif-text">
                          <strong>{n.title}</strong>
                          <small>{n.sub}</small>
                        </span>
                      </button>
                      {n.sig && (
                        <button className="notif-dismiss" onClick={() => dismissNotif(n.sig)} aria-label="Dismiss notification" title="Dismiss">
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      <div className="topbar-right" ref={menuRef}>
        <button
          className="profile-btn"
          onClick={() => { setMenuOpen((v) => !v); setBellOpen(false); setPlusOpen(false); }}
          aria-haspopup="menu"
        >
          <Avatar name={employee?.name} size={32} />
          <span className="profile-meta">
            <strong>{employee?.name}</strong>
            <small>{employee?.employee_id}</small>
          </span>
        </button>

        {menuOpen && (
          <div className="profile-menu" role="menu">
            <div className="profile-menu-head">
              <Avatar name={employee?.name} size={40} />
              <div>
                <strong>{employee?.name}</strong>
                <small>{employee?.email}</small>
                <span className="profile-role">{employee?.role === 'admin' ? 'Workspace owner' : employee?.role === 'viewer' ? 'Viewer · read-only' : 'Team member'}</span>
              </div>
            </div>
            <button className="profile-menu-item" onClick={() => { setMenuOpen(false); navigate('/settings'); }}>
              <SettingsIcon size={16} /> Settings &amp; PIN
            </button>
            <button className="profile-menu-item" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              {theme === 'dark' ? 'Light mode' : 'Dark mode'}
            </button>
            <button className="profile-menu-item danger" onClick={logout}>
              <LogOut size={16} /> Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
