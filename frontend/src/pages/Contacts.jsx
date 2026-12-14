import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Plus, Pencil, Trash2, Mail, Phone, Building2, Tag, StickyNote, Download, Upload, CalendarClock, Paperclip, GitMerge, Send, Eraser } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Badge, Spinner, Modal, EmptyState, CONTACT_TONE, Skeleton } from '../components/ui';
import Attachments from '../components/Attachments';

const STATUSES = ['lead', 'prospect', 'customer', 'churned'];
const isViewerRole = (r) => r === 'viewer';

function ContactTimeline({ contactId }) {
  const [events, setEvents] = useState(null);

  useEffect(() => {
    let alive = true;
    setEvents(null);
    api.contactTimeline(contactId)
      .then((res) => { if (alive) setEvents(res.timeline || []); })
      .catch(() => { if (alive) setEvents([]); });
    return () => { alive = false; };
  }, [contactId]);

  return (
    <>
      <div className="detail-section-title"><CalendarClock size={12} /> Timeline</div>
      {events === null && <div className="muted" style={{ fontSize: 13 }}>Loading…</div>}
      {events !== null && events.length === 0 && (
        <div className="muted" style={{ fontSize: 13 }}>No recorded activity yet.</div>
      )}
      {events !== null && events.length > 0 && (
        <ol className="timeline">
          {events.map((ev, i) => (
            <li key={i} className="timeline-item">
              <span className={`timeline-dot kind-${String(ev.kind || 'generic').replace(/[^a-z-]/gi, '')}`} />
              <div className="timeline-body">
                <div className="timeline-text">{ev.text}</div>
                <div className="timeline-meta">
                  {ev.by ? <>{ev.by} · </> : null}{formatWhen(ev.at)}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function formatWhen(value) {
  if (!value) return '';
  const d = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function Contacts() {
  const { employee } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [contacts, setContacts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [modal, setModal] = useState(null); // 'create' | 'edit' | null
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dupes, setDupes] = useState(null); // null=closed, 'loading', or [{email, contacts:[...]}]
  const [dupeBusy, setDupeBusy] = useState(false);
  const [emailModal, setEmailModal] = useState(null); // null | {subject, text}
  const [sendingEmail, setSendingEmail] = useState(false);
  const [cfDefs, setCfDefs] = useState([]);
  const isAdmin = employee?.role === 'admin';
  const isViewer = isViewerRole(employee?.role);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, e] = await Promise.all([
        api.listContacts({ search, status: statusFilter }),
        api.listEmployeesPublic(),
      ]);
      setContacts(c.contacts);
      setNextCursor(c.nextCursor || null);
      setTotal(typeof c.total === 'number' ? c.total : c.contacts.length);
      setSelectedIds([]);
      setEmployees(e.employees);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const c = await api.listContacts({ search, status: statusFilter }, nextCursor);
      setContacts((prev) => [...prev, ...c.contacts]);
      setNextCursor(c.nextCursor || null);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, search, statusFilter]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleSelectAll = () => {
    setSelectedIds((prev) => (prev.length === contacts.length ? [] : contacts.map((c) => c.id)));
  };
  const runBulk = async (action, value) => {
    if (!selectedIds.length || bulkBusy) return;
    if (action === 'delete' && !window.confirm(`Delete ${selectedIds.length} contact(s)? This cannot be undone.`)) return;
    setBulkBusy(true);
    setError('');
    try {
      const { affected } = await api.bulkContacts(selectedIds, action, value);
      setNotice(`Bulk ${action} applied to ${affected} contact(s).`);
      await load();
    } catch (err) {
      setError(err.message || 'Bulk action failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  // Honor ?focus=id from global search.
  const focus = searchParams.get('focus');
  useEffect(() => {
    if (focus && contacts.length) {
      setSelectedId(Number(focus));
      searchParams.delete('focus');
      setSearchParams(searchParams, { replace: true });
    }
  }, [focus, contacts]); // eslint-disable-line

  // Honor ?new=1 from the quick-create menu.
  const wantsNew = searchParams.get('new');
  useEffect(() => {
    if (wantsNew === '1') {
      openCreate();
      searchParams.delete('new');
      setSearchParams(searchParams, { replace: true });
    }
  }, [wantsNew]); // eslint-disable-line

  const exportCsv = async () => {
    setError('');
    setNotice('');
    try {
      await api.downloadCsv('contacts');
      setNotice('Contacts CSV downloaded.');
    } catch (err) {
      setError(err.message || 'Export failed.');
    }
  };

  const importCsv = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const text = await file.text();
      const result = await api.importContactsCsv(text);
      const parts = [`${result.created} added`];
      if (result.skipped) parts.push(`${result.skipped} skipped (duplicate email)`);
      if (result.errors && result.errors.length) parts.push(`${result.errors.length} row(s) had errors`);
      setNotice(parts.join(' · ') + '.');
      await load();
    } catch (err) {
      setError(err.message || 'Import failed. Check the CSV format.');
    }
  };

  useEffect(() => {
    api.customFields('contact').then((r) => setCfDefs(r.fields || [])).catch(() => setCfDefs([]));
  }, []);

  useEffect(() => {
    if (!selectedId && contacts.length) setSelectedId(contacts[0].id);
  }, [contacts]); // eslint-disable-line

  const selected = contacts.find((c) => c.id === selectedId) || null;

  const openCreate = () => {
    setForm({ name: '', company: '', email: '', phone: '', status: 'lead', owner_id: employee.id, tags: '', notes: '', custom_fields: {} });
    setError('');
    setModal('create');
  };
  const openEdit = (c) => {
    setForm({ ...c, owner_id: c.owner_id || '', tags: c.tags || '', notes: c.notes || '', custom_fields: { ...(c.custom_fields || {}) } });
    setError('');
    setModal('edit');
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.name || !form.name.trim()) { setError('Contact name is required.'); return; }
    setSaving(true);
    try {
      const payload = {
        name: form.name, company: form.company, email: form.email, phone: form.phone,
        status: form.status, owner_id: form.owner_id || null, tags: form.tags, notes: form.notes,
        custom_fields: form.custom_fields || {},
      };
      if (modal === 'create') await api.createContact(payload);
      else await api.updateContact(selected.id, payload);
      setModal(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const anonymize = async (c) => {
    if (!window.confirm(`Anonymize "${c.name}"? Erases name, company, email, phone, tags, notes, custom fields + their attachment files. Commercial history (deals) is kept but unlinked. This cannot be undone.`)) return;
    try {
      await api.anonymizeContact(c.id);
      setSelectedId(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (c) => {
    if (!window.confirm(`Delete ${c.name}? This cannot be undone.`)) return;
    await api.deleteContact(c.id);
    setSelectedId(null);
    await load();
  };

  const ownerName = (id) => (employees.find((e) => e.id === id) || {}).name || '—';

  const openDuplicates = async () => {
    setDupes('loading');
    try {
      const { groups } = await api.contactDuplicates();
      setDupes(groups || []);
    } catch (err) {
      setNotice(err.message || 'Could not scan for duplicates.');
      setDupes(null);
    }
  };

  const mergeGroup = async (group, keepId) => {
    const mergeIds = group.contacts.map((c) => c.id).filter((id) => id !== keepId);
    if (!mergeIds.length) return;
    if (!window.confirm(`Merge ${mergeIds.length} duplicate(s) into "${group.contacts.find((c) => c.id === keepId)?.name}"? Deals, timeline activity and attachments move over; the duplicates are deleted.`)) return;
    setDupeBusy(true);
    try {
      await api.mergeContacts(keepId, mergeIds);
      setNotice(`Merged ${mergeIds.length} duplicate(s).`);
      await load();
      await openDuplicates();
    } catch (err) {
      setError(err.message || 'Merge failed.');
    } finally {
      setDupeBusy(false);
    }
  };

  const sendEmail = async (e) => {
    e.preventDefault();
    if (!emailModal || !selected) return;
    if (!emailModal.subject.trim() || !emailModal.text.trim()) { setError('Subject and message are required.'); return; }
    setSendingEmail(true);
    setError('');
    try {
      await api.sendContactEmail(selected.id, { subject: emailModal.subject.trim(), text: emailModal.text });
      setNotice(`Email sent to ${selected.email}.`);
      setEmailModal(null);
    } catch (err) {
      setError(err.message || 'Sending failed.');
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div className="page-flush">
      <div className="split">
        <div className="split-list">
          <div className="split-list-head">
            <div className="row-between">
              <strong style={{ fontSize: 15 }}>Contacts</strong>
              {!isViewer && <button className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={15} /> New</button>}
            </div>
            <div className="list-actions">
              <button className="btn btn-sm" onClick={exportCsv} title="Download all contacts as CSV"><Download size={14} /> Export CSV</button>
              {!isViewer && <button className="btn btn-sm" onClick={() => fileRef.current && fileRef.current.click()} title="Import contacts from a CSV file"><Upload size={14} /> Import CSV</button>}
              {isAdmin && <button className="btn btn-sm" onClick={openDuplicates} title="Find contacts sharing the same email and merge them"><GitMerge size={14} /> Duplicates</button>}
              <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={importCsv} />
            </div>
            {notice && <div className="notice" role="status">{notice}</div>}
            {error && <div className="login-error" role="alert" style={{ margin: '0 0 8px' }}>{error}</div>}
            <div className="row-search">
              <Search size={15} className="search-icon" />
              <input placeholder="Search contacts" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </div>
          {!loading && contacts.length > 0 && !isViewer && (
            <div className="list-select-head">
              <input
                type="checkbox"
                className="contact-select"
                checked={contacts.length > 0 && selectedIds.length === contacts.length}
                onChange={toggleSelectAll}
                aria-label="Select all shown contacts"
                title="Select all shown"
              />
              <span className="muted" style={{ fontSize: 11 }}>
                {contacts.length} of {total} shown{selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : ''}
              </span>
            </div>
          )}
          <div className="row-scroll">
            {loading && (
              <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <Skeleton width={36} height={36} radius={18} />
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <Skeleton width="55%" height={12} />
                      <Skeleton width="75%" height={10} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loading && contacts.length === 0 && (
              <div className="empty-state" style={{ padding: 30 }}>
                <div className="empty-title">No contacts</div>
                <div className="empty-hint">Add your first contact to get started.</div>
              </div>
            )}
            {contacts.map((c) => (
              <div key={c.id} className={`contact-row-wrap${c.id === selectedId ? ' active' : ''}`}>
                {!isViewer && (
                  <input
                    type="checkbox"
                    className="contact-select"
                    checked={selectedIds.includes(c.id)}
                    onChange={() => toggleSelect(c.id)}
                    aria-label={`Select ${c.name}`}
                    onClick={(e) => e.stopPropagation()}
                  />
                )}
                <button
                  className="contact-row"
                  onClick={() => setSelectedId(c.id)}
                >
                  <Avatar name={c.name} size={36} />
                <span style={{ minWidth: 0 }}>
                  <span className="cr-name" style={{ display: 'block' }}>{c.name}</span>
                  <span className="cr-meta" style={{ display: 'block' }}>{c.company || c.email || '—'}</span>
                </span>
                <Badge tone={CONTACT_TONE[c.status]} style={{ marginLeft: 'auto' }}>{c.status}</Badge>
                </button>
              </div>
            ))}
            {nextCursor && !loading && (
              <div className="load-more-wrap">
                <button className="btn btn-sm" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : `Load more (${total - contacts.length} remaining)`}
                </button>
              </div>
            )}
          </div>
          {selectedIds.length > 0 && !isViewer && (
            <div className="bulk-bar" role="toolbar" aria-label="Bulk actions">
              <span className="bulk-count">{selectedIds.length} selected</span>
              <select
                className="input"
                defaultValue=""
                disabled={bulkBusy}
                onChange={(e) => {
                  const v = e.target.value;
                  e.target.value = '';
                  if (v === '__unassign__') runBulk('assign', null);
                  else if (v) runBulk('assign', v);
                }}
                aria-label="Assign owner"
              >
                <option value="">Assign to…</option>
                {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
                <option value="__unassign__">Unassigned</option>
              </select>
              <select
                className="input"
                defaultValue=""
                disabled={bulkBusy}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v) runBulk('status', v);
                }}
                aria-label="Set status"
              >
                <option value="">Set status…</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
              </select>
              <button
                className="btn btn-sm"
                disabled={bulkBusy}
                onClick={() => {
                  const tag = window.prompt('Add tag to selected contacts:');
                  if (tag && tag.trim()) runBulk('tag', tag.trim());
                }}
              >Tag…</button>
              <button className="btn btn-sm btn-danger" disabled={bulkBusy} onClick={() => runBulk('delete')}>
                {bulkBusy ? 'Working…' : 'Delete'}
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => setSelectedIds([])}>Clear</button>
            </div>
          )}
        </div>

        <div className="split-detail">
          {!selected && <EmptyState title="Select a contact" hint="Choose a contact from the list or create a new one." />}
          {selected && (
            <>
              <div className="detail-head">
                <Avatar name={selected.name} size={56} />
                <div style={{ flex: 1 }}>
                  <div className="dh-name">{selected.name}</div>
                  <div className="dh-sub">{selected.company || 'No company'}</div>
                  <div style={{ marginTop: 8 }}><Badge tone={CONTACT_TONE[selected.status]}>{selected.status}</Badge></div>
                </div>
                <div className="row-actions">
                  {!isViewer && <button className="btn btn-sm" onClick={() => setEmailModal({ subject: '', text: '' })} title={selected.email ? `Email ${selected.email}` : 'No email on file'} disabled={!selected.email}><Send size={14} /> Email</button>}
                  {!isViewer && <button className="btn btn-sm" onClick={() => openEdit(selected)}><Pencil size={14} /> Edit</button>}
                  {!isViewer && <button className="btn btn-sm btn-danger" onClick={() => remove(selected)}><Trash2 size={14} /></button>}
                  {isAdmin && <button className="btn btn-sm btn-danger" title="GDPR erasure: wipe this contact's personal data" onClick={() => anonymize(selected)}><Eraser size={14} /></button>}
                </div>
              </div>

              <div className="kv">
                <div className="kv-item">
                  <span className="kv-label"><Mail size={11} /> Email</span>
                  <span className="kv-value">{selected.email || '—'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label"><Phone size={11} /> Phone</span>
                  <span className="kv-value">{selected.phone || '—'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label"><Building2 size={11} /> Company</span>
                  <span className="kv-value">{selected.company || '—'}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Owner</span>
                  <span className="kv-value">{ownerName(selected.owner_id)}</span>
                </div>
              </div>

              {cfDefs.length > 0 && selected.custom_fields && Object.keys(selected.custom_fields).length > 0 && (
                <>
                  <div className="detail-section-title">Custom fields</div>
                  <div className="kv">
                    {cfDefs.map((def) => {
                      const v = selected.custom_fields[def.key];
                      if (v === null || v === undefined || v === '') return null;
                      return (
                        <div className="kv-item" key={def.key}>
                          <span className="kv-label">{def.label}</span>
                          <span className="kv-value">{String(v)}</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {selected.tags && (
                <>
                  <div className="detail-section-title"><Tag size={12} /> Tags</div>
                  <div className="flex gap-8" style={{ flexWrap: 'wrap' }}>
                    {selected.tags.split(',').map((t) => t.trim()).filter(Boolean).map((t) => <Badge key={t} tone="purple">{t}</Badge>)}
                  </div>
                </>
              )}

              {selected.notes && (
                <>
                  <div className="detail-section-title"><StickyNote size={12} /> Notes</div>
                  <div style={{ fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{selected.notes}</div>
                </>
              )}

              <Attachments entityType="contact" entityId={selected.id} />

              <ContactTimeline contactId={selected.id} />
            </>
          )}
        </div>
      </div>

      <Modal
        open={!!modal}
        title={modal === 'edit' ? 'Edit contact' : 'New contact'}
        onClose={() => setModal(null)}
        footer={
          <>
            <button className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </>
        }
      >
        {error && <div className="login-error">{error}</div>}
        <div className="field">
          <label>Name *</label>
          <input className="input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </div>
        <div className="field">
          <label>Company</label>
          <input className="input" value={form.company || ''} onChange={(e) => setForm({ ...form, company: e.target.value })} />
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Email</label>
            <input className="input" type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Phone</label>
            <input className="input" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
        </div>
        <div className="flex gap-12">
          <div className="field" style={{ flex: 1 }}>
            <label>Status</label>
            <select className="input" value={form.status || 'lead'} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Owner</label>
            <select className="input" value={form.owner_id || ''} onChange={(e) => setForm({ ...form, owner_id: e.target.value ? Number(e.target.value) : '' })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Tags (comma separated)</label>
          <input className="input" value={form.tags || ''} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="vip, enterprise" />
        </div>
        {cfDefs.length > 0 && (
          <>
            <div className="detail-section-title" style={{ marginTop: 4 }}>Custom fields</div>
            {cfDefs.map((def) => {
              const value = (form.custom_fields && form.custom_fields[def.key]) ?? '';
              const setVal = (v) => setForm({ ...form, custom_fields: { ...(form.custom_fields || {}), [def.key]: v === '' ? null : v } });
              return (
                <div className="field" key={def.key}>
                  <label>{def.label}{def.required ? ' *' : ''}</label>
                  {def.type === 'select' ? (
                    <select className="input" value={value} onChange={(e) => setVal(e.target.value)}>
                      <option value="">—</option>
                      {(def.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : def.type === 'number' ? (
                    <input className="input" type="number" step="any" value={value} onChange={(e) => setVal(e.target.value)} />
                  ) : def.type === 'date' ? (
                    <input className="input" type="date" value={value} onChange={(e) => setVal(e.target.value)} />
                  ) : (
                    <input className="input" value={value} onChange={(e) => setVal(e.target.value)} />
                  )}
                </div>
              );
            })}
          </>
        )}
        <div className="field">
          <label>Notes</label>
          <textarea value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>

      {/* Duplicate scanner + merge (admin) */}
      <Modal
        open={dupes !== null}
        title="Duplicate contacts"
        onClose={() => setDupes(null)}
        footer={<button className="btn" onClick={() => setDupes(null)}>Close</button>}
      >
        {dupes === 'loading' ? (
          <div className="muted" style={{ fontSize: 13 }}>Scanning for duplicate emails…</div>
        ) : !Array.isArray(dupes) || dupes.length === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>No duplicates found — contacts sharing the same email will show up here.</div>
        ) : (
          <div className="dupe-list">
            {dupes.map((group) => (
              <div className="dupe-group" key={group.email}>
                <div className="dupe-email">{group.email}</div>
                {group.contacts.map((c, i) => (
                  <div className="dupe-row" key={c.id}>
                    <div className="dupe-main">
                      <strong>{c.name}</strong>
                      <span className="muted">{[c.company, c.phone].filter(Boolean).join(' · ') || '—'}</span>
                    </div>
                    {i === 0 ? (
                      <span className="muted" style={{ fontSize: 11 }}>Keep</span>
                    ) : (
                      <button className="btn btn-sm" disabled={dupeBusy} onClick={() => mergeGroup(group, group.contacts[0].id)}>
                        Merge into first
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
            <div className="login-hint">"Merge into first" keeps the oldest record (top of each group) and folds the others into it — deals, timeline activity and attachments move over, duplicate rows are deleted.</div>
          </div>
        )}
      </Modal>

      {/* Email composer — sends via the server's SMTP transport */}
      <Modal
        open={!!emailModal}
        title={selected ? `Email ${selected.name}` : 'Email contact'}
        onClose={() => setEmailModal(null)}
        footer={
          <>
            <button className="btn" onClick={() => setEmailModal(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={sendEmail} disabled={sendingEmail}>{sendingEmail ? 'Sending…' : 'Send'}</button>
          </>
        }
      >
        {error && <div className="login-error" role="alert">{error}</div>}
        <form onSubmit={sendEmail}>
          <div className="field">
            <label>To</label>
            <input className="input" value={selected?.email || ''} readOnly disabled />
          </div>
          <div className="field">
            <label>Subject *</label>
            <input className="input" value={emailModal?.subject || ''} onChange={(e) => setEmailModal({ ...emailModal, subject: e.target.value })} autoFocus required />
          </div>
          <div className="field">
            <label>Message *</label>
            <textarea value={emailModal?.text || ''} onChange={(e) => setEmailModal({ ...emailModal, text: e.target.value })} required />
          </div>
        </form>
      </Modal>
    </div>
  );
}
