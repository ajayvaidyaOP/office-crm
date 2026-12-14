import React, { useCallback, useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  Activity,
  MessageSquare,
  Users,
  KanbanSquare,
  CheckSquare,
  BarChart3,
  Building2,
  CalendarDays,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../auth';
import { api } from '../api';
import { Avatar } from './ui';
import Logo from './Logo';

/**
 * Labeled workspace sidebar (Teams-style): grouped navigation, live badges
 * for my open tasks and unread team chat, and a workspace footer card.
 */
export default function AppSidebar() {
  const { employee, logout } = useAuth();
  const navigate = useNavigate();
  const isOwner = employee?.role === 'admin';
  const [badges, setBadges] = useState({ tasks: 0, chat: 0 });

  const refreshBadges = useCallback(async () => {
    try {
      const [dash, chat] = await Promise.all([
        api.dashboard().catch(() => null),
        api.chatMessages().catch(() => null),
      ]);
      const seen = Number(localStorage.getItem('crm_chat_seen') || 0);
      const unread = (chat?.messages || []).filter((m) => m.id > seen).length;
      setBadges({ tasks: dash?.myStats?.openTasks || 0, chat: unread });
    } catch (_) {
      /* badges are best-effort */
    }
  }, []);

  useEffect(() => {
    refreshBadges();
    const id = setInterval(refreshBadges, 30000);
    const onSeen = () => refreshBadges();
    window.addEventListener('crm:chat-seen', onSeen);
    return () => {
      clearInterval(id);
      window.removeEventListener('crm:chat-seen', onSeen);
    };
  }, [refreshBadges]);

  const groups = [
    {
      label: 'Workspace',
      items: [
        { to: '/', label: 'Dashboard', icon: LayoutGrid, end: true },
        { to: '/activity', label: 'Activity', icon: Activity },
        { to: '/calendar', label: 'Calendar', icon: CalendarDays },
        { to: '/chat', label: 'Chat', icon: MessageSquare, badge: badges.chat },
      ],
    },
    {
      label: 'Sales',
      items: [
        { to: '/contacts', label: 'Contacts', icon: Users },
        { to: '/pipeline', label: 'Pipeline', icon: KanbanSquare },
        { to: '/tasks', label: 'Tasks', icon: CheckSquare, badge: badges.tasks },
        { to: '/reports', label: 'Reports', icon: BarChart3 },
      ],
    },
    ...(isOwner
      ? [{ label: 'Manage', items: [
          { to: '/team', label: 'Team & access', icon: Building2 },
          { to: '/audit', label: 'Audit log', icon: ShieldCheck },
        ] }]
      : []),
  ];

  return (
    <nav className="sidebar" aria-label="Primary navigation">
      <button className="side-brand" onClick={() => navigate('/')} title="Office CRM — Dashboard">
        <span className="side-logo"><Logo size={26} /></span>
        <span className="side-brand-text">
          <strong>Office CRM</strong>
          <small>HQ WORKSPACE</small>
        </span>
      </button>

      <div className="side-scroll">
        {groups.map((group) => (
          <div className="side-group" key={group.label}>
            <div className="side-group-label">{group.label}</div>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `side-item${isActive ? ' active' : ''}`}
                >
                  <Icon size={17} strokeWidth={1.8} />
                  <span className="side-label">{item.label}</span>
                  {item.badge > 0 && <span className="side-badge">{item.badge}</span>}
                </NavLink>
              );
            })}
          </div>
        ))}
      </div>

      <div className="side-foot">
        <button className="side-user" onClick={() => navigate('/settings')} title="Your settings">
          <Avatar name={employee?.name} size={34} />
          <span className="side-user-meta">
            <strong>{employee?.name}</strong>
            <small>{employee?.employee_id} · {isOwner ? 'Owner' : employee?.role === 'viewer' ? 'Viewer' : 'Member'}</small>
          </span>
        </button>
        <button className="side-signout" onClick={logout} title="Sign out" aria-label="Sign out">
          <LogOut size={16} />
        </button>
      </div>
    </nav>
  );
}
