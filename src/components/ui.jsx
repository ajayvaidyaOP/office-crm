import React, { useEffect } from 'react';

/* ----------------------------- helpers ----------------------------- */

export function initials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_COLORS = [
  '#5b5fc7', '#0078d4', '#038387', '#8764b8', '#ca5010',
  '#c19c00', '#0e7c66', '#986f0b', '#8e562e', '#5c2e63',
];

export function avatarColor(seed = '') {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/* ----------------------------- Avatar ----------------------------- */

export function Avatar({ name = '', size = 32, title }) {
  const bg = avatarColor(name || '?');
  return (
    <span
      className="avatar"
      title={title || name}
      style={{
        width: size,
        height: size,
        background: bg,
        fontSize: Math.round(size * 0.4),
      }}
    >
      {initials(name)}
    </span>
  );
}

/* ----------------------------- Badge ----------------------------- */

const TONES = {
  neutral: 'badge-neutral',
  blue: 'badge-blue',
  green: 'badge-green',
  purple: 'badge-purple',
  red: 'badge-red',
  amber: 'badge-amber',
  gray: 'badge-gray',
};

export function Badge({ children, tone = 'neutral', style }) {
  return <span className={`badge ${TONES[tone] || TONES.neutral}`} style={style}>{children}</span>;
}

/* status -> tone maps (shared across pages) */
export const CONTACT_TONE = {
  lead: 'amber',
  prospect: 'blue',
  customer: 'green',
  churned: 'gray',
};
export const DEAL_TONE = {
  new: 'gray',
  contacted: 'blue',
  qualified: 'purple',
  proposal: 'amber',
  won: 'green',
  lost: 'red',
};
export const PRIORITY_TONE = {
  low: 'gray',
  normal: 'blue',
  high: 'amber',
  urgent: 'red',
};
export const TASK_TONE = {
  open: 'blue',
  in_progress: 'amber',
  done: 'green',
};

/* ----------------------------- Spinner ----------------------------- */

export function Spinner({ size = 22 }) {
  return (
    <span
      className="spinner"
      style={{ width: size, height: size, borderWidth: Math.max(2, size / 11) }}
      aria-label="Loading"
    />
  );
}

export function FullSpinner() {
  return (
    <div className="full-spinner">
      <Spinner size={34} />
    </div>
  );
}

/* ----------------------------- EmptyState ----------------------------- */

export function EmptyState({ icon: Icon, title, hint, action }) {
  return (
    <div className="empty-state">
      {Icon && (
        <span className="empty-icon">
          <Icon size={26} />
        </span>
      )}
      <div className="empty-title">{title}</div>
      {hint && <div className="empty-hint">{hint}</div>}
      {action}
    </div>
  );
}

/* ----------------------------- Skeleton ----------------------------- */

export function Skeleton({ height = 16, width = '100%', radius = 6, className = '' }) {
  return (
    <div
      className={`skeleton${className ? ' ' + className : ''}`}
      style={{ height, width, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

/* ----------------------------- Modal ----------------------------- */

export function Modal({ open, title, onClose, children, footer, width = 520 }) {
  const dialogRef = React.useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    // Focus the first meaningful control (or the dialog itself).
    const focusables = dialog
      ? dialog.querySelectorAll('input, select, textarea, button, [tabindex]:not([tabindex="-1"])')
      : [];
    const first = focusables[0] || dialog;
    if (first && first.focus) first.focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        onClose && onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      // Trap Tab/Shift+Tab inside the dialog while it is open.
      const list = Array.from(
        dialog.querySelectorAll('input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])')
      ).filter((el) => !el.disabled && el.offsetParent !== null);
      if (!list.length) return;
      const firstEl = list[0];
      const lastEl = list[list.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onMouseDown={onClose}>
      <div
        className="modal"
        ref={dialogRef}
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ----------------------------- StatCard ----------------------------- */

export function StatCard({ label, value, sub, icon: Icon, tone = 'purple' }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {Icon && (
          <span className={`stat-icon tone-${tone}`}>
            <Icon size={18} />
          </span>
        )}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
