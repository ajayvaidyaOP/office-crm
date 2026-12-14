/** Small shared formatting helpers. */

export function timeAgo(input) {
  const then = new Date(input.replace(' ', 'T') + 'Z').getTime();
  if (Number.isNaN(then)) return '';
  const diff = Math.max(0, Date.now() - then);
  const s = Math.floor(diff / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return formatDate(input);
}

export function formatMoney(amount, currency = 'USD') {
  const n = Number(amount) || 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(n);
  } catch (_) {
    return `${currency} ${n.toLocaleString()}`;
  }
}

export function formatDate(input) {
  if (!input) return '—';
  const d = new Date(input.replace(' ', 'T') + (input.includes('T') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return input;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(input) {
  if (!input) return '—';
  const d = new Date(input.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return input;
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function clockTime(input) {
  const d = new Date(input.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
