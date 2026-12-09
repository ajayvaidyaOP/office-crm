import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Paperclip, Download, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';

export default function Attachments({ entityType, entityId }) {
  const { employee } = useAuth();
  const isViewer = employee?.role === 'viewer';
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const { attachments } = await api.listAttachments(entityType, entityId);
      setItems(attachments);
    } catch (err) {
      setError(err.message || 'Could not load attachments.');
      setItems([]);
    }
  }, [entityType, entityId]);

  useEffect(() => { load(); }, [load]);

  const onUpload = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await api.uploadAttachment(entityType, entityId, file);
      await load();
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (att) => {
    if (!window.confirm(`Remove ${att.filename}?`)) return;
    try {
      await api.deleteAttachment(att.id);
      await load();
    } catch (err) {
      setError(err.message || 'Delete failed.');
    }
  };

  const canDelete = (att) => employee && (att.uploaded_by === employee.id || employee.role === 'admin');
  const sizeLabel = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  return (
    <>
      <div className="detail-section-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Paperclip size={12} /> Files{items && items.length > 0 ? ` (${items.length})` : ''}</span>
        {!isViewer && (
          <button className="btn btn-sm btn-ghost" onClick={() => fileRef.current && fileRef.current.click()} disabled={busy}>
            {busy ? 'Uploading…' : '+ Attach'}
          </button>
        )}
        <input ref={fileRef} type="file" style={{ display: 'none' }} onChange={onUpload}
          accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.md,.doc,.docx,.xls,.xlsx,.ppt,.pptx" />
      </div>
      {error && <div className="login-error" role="alert" style={{ margin: '0 0 8px' }}>{error}</div>}
      {items === null && <div className="muted" style={{ fontSize: 13 }}>Loading…</div>}
      {items !== null && items.length === 0 && <div className="muted" style={{ fontSize: 13 }}>No files yet. Attach proposals, contracts or screenshots.</div>}
      {items !== null && items.length > 0 && (
        <div className="attach-list">
          {items.map((att) => (
            <div className="attach-item" key={att.id}>
              <span className="attach-ic"><Paperclip size={14} /></span>
              <div className="attach-main">
                <div className="attach-name" title={att.filename}>{att.filename}</div>
                <div className="attach-meta">{sizeLabel(att.size)} · {att.uploader_name || 'Unknown'}</div>
              </div>
              <button className="attach-btn" onClick={() => api.downloadAttachment(att.id, att.filename).catch((err) => setError(err.message))} title="Download" aria-label={`Download ${att.filename}`}>
                <Download size={14} />
              </button>
              {!isViewer && canDelete(att) && (
                <button className="attach-btn danger" onClick={() => remove(att)} title="Remove" aria-label={`Remove ${att.filename}`}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

