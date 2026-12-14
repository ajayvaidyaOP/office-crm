/**
 * Tiny SSE bridge: one shared EventSource per session, fan-out onto window
 * CustomEvents so any component can subscribe without prop drilling.
 * `useCrmEvent('message_created', handler)` in src/hooks.js,
 * or `window.addEventListener('crm:event', ...)`.
 *
 * If EventSource fails (older browser, blocked stream) the app keeps working —
 * chat falls back to polling and notifications refresh on navigation.
 */
import { useEffect } from 'react';
import { tokenStore } from './api';

let source = null;
let refs = 0;

function ensureSource() {
  if (source) return source;
  if (typeof window === 'undefined') return null;
  const token = tokenStore.get();
  // Token rides the query channel — EventSource cannot set headers.
  const url = token ? `/api/events?access_token=${encodeURIComponent(token)}` : '/api/events';
  try {
    source = new EventSource(url);
  } catch (_) {
    return null;
  }
  const emit = (type) => (e) => {
    let data = null;
    try { data = JSON.parse(e.data); } catch (_) { /* non-JSON payload */ }
    window.dispatchEvent(new CustomEvent('crm:event', { detail: { type, data } }));
  };
  source.addEventListener('message_created', emit('message_created'));
  source.addEventListener('notification', emit('notification'));
  source.onerror = () => {
    // Browser auto-reconnects; nothing to do here.
  };
  return source;
}

/** Mount once near the app root; returns nothing. */
export function useCrmEventBridge() {
  useEffect(() => {
    refs += 1;
    ensureSource();
    return () => {
      refs -= 1;
      if (refs <= 0 && source) {
        source.close();
        source = null;
        refs = 0;
      }
    };
  }, []);
}

/** Subscribe to a server event type for the lifetime of this component. */
export function useCrmEvent(type, handler) {
  useEffect(() => {
    let alive = true;
    const listener = (e) => {
      if (!alive) return;
      if (e.detail && (!type || e.detail.type === type)) handler(e.detail.data, e.detail.type);
    };
    window.addEventListener('crm:event', listener);
    return () => {
      alive = false;
      window.removeEventListener('crm:event', listener);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);
}
