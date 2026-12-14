import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Send, Hash } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Spinner } from '../components/ui';
import { clockTime } from '../utils';
import { useCrmEvent } from '../events';

export default function Chat() {
  const { employee } = useAuth();
  const isViewer = employee?.role === 'viewer';
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const bodyRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const { messages } = await api.chatMessages();
      setMessages(messages);
      // Viewing the channel marks everything as read (clears the sidebar/bell badge).
      const maxId = messages.reduce((acc, m) => Math.max(acc, m.id), 0);
      if (maxId) {
        try { localStorage.setItem('crm_chat_seen', String(maxId)); } catch (_) { /* storage blocked */ }
        try { window.dispatchEvent(new Event('crm:chat-seen')); } catch (_) { /* ignore */ }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Real-time: the shared SSE stream pushes every new chat message. Dedupe by
  // id so the fallback poll and the stream can race safely.
  useCrmEvent('message_created', useCallback((msg) => {
    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    const maxId = (msg.id || 0);
    try { localStorage.setItem('crm_chat_seen', String(maxId)); } catch (_) { /* blocked */ }
    try { window.dispatchEvent(new Event('crm:chat-seen')); } catch (_) { /* ignore */ }
  }, []));

  // Fallback poll in case the SSE stream is unavailable (keeps chat usable).
  useEffect(() => {
    const id = setInterval(load, 12000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [messages]);

  const send = async (e) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    setSending(true);
    setText('');
    try {
      await api.sendChat(value);
      await load();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="page-flush">
      <div className="chat">
        <div className="chat-head">
          <Hash size={18} className="muted" />
          <div>
            <div className="ch-title">General</div>
            <div className="ch-sub">Team channel · everyone in the workspace</div>
          </div>
        </div>

        <div className="chat-body" ref={bodyRef}>
          {loading ? <Spinner size={26} /> : messages.map((m) => {
            const mine = m.employee_id === employee.id;
            const metaStyle = mine ? { color: 'rgba(255,255,255,.85)' } : undefined;
            return (
              <div key={m.id} className={`msg${mine ? ' me' : ''}`}>
                {!mine && <Avatar name={m.employee_name} size={34} />}
                <div>
                  {!mine && <div className="msg-meta">{m.employee_name}</div>}
                  <div className="msg-bubble">
                    <div className="msg-meta" style={metaStyle}>{clockTime(m.created_at)}</div>
                    <div className="msg-text">{m.text}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {isViewer ? (
          <div className="chat-composer" style={{ justifyContent: 'center', color: 'var(--muted)', fontSize: 13 }}>
            Your role is read-only — you can follow the conversation but not post.
          </div>
        ) : (
        <form className="chat-composer" onSubmit={send}>
          <textarea
            placeholder="Type a message to the team…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e); } }}
          />
          <button className="btn btn-primary" type="submit" disabled={sending || !text.trim()}>
            <Send size={16} /> Send
          </button>
        </form>
        )}
      </div>
    </div>
  );
}
