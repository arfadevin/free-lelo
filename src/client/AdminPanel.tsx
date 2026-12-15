import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity, AlertCircle, ArrowDownRight, ArrowRight, Ban, CheckCircle2, ChevronRight,
  CircleDollarSign, Clock3, FileImage, FileText, Globe2, LayoutDashboard, LoaderCircle,
  RefreshCw, Search, Settings2, ShieldAlert, ShieldCheck, Trash2, UploadCloud, Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { apiFetch, ApiError } from './api';
import TurnstileWidget from './TurnstileWidget';
import { formatDate, money, titleCase } from './format';
import type { AppUser, GuideScreenshot, SiteConfig } from './types';

type Notify = (text: string, kind?: 'success' | 'error' | 'info') => void;
type AdminTab = 'overview' | 'users' | 'subdomains' | 'payments' | 'settings' | 'reports' | 'activity' | 'guides';

const TAB_ITEMS: { key: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'users', label: 'Users', icon: Users },
  { key: 'subdomains', label: 'Subdomains', icon: Globe2 },
  { key: 'payments', label: 'Payments', icon: CircleDollarSign },
  { key: 'reports', label: 'Abuse reports', icon: ShieldAlert },
  { key: 'settings', label: 'Settings', icon: Settings2 },
  { key: 'guides', label: 'Guide screenshots', icon: FileImage },
  { key: 'activity', label: 'Activity log', icon: Activity },
];

function AdminLoading() { return <div className="admin-loading"><span className="spinner spinner-large" />Loading admin data…</div>; }
function AdminError({ text, retry }: { text: string; retry: () => void }) { return <div className="error-state"><AlertCircle size={17} /><span>{text}</span><button className="text-action" onClick={retry}>Retry <ArrowRight size={14} /></button></div>; }

export default function AdminPanel({ user, profile, sessionReady, openLogin, notify, config }: {
  user: User | null; profile: AppUser | null; sessionReady: boolean; openLogin: () => void; notify: Notify; config: SiteConfig;
}) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');

  const resetChallenge = () => { setChallenge(null); setResetKey((value) => value + 1); };
  const callAction = useCallback(async <T,>(path: string, method = 'POST', body: unknown = {}) => {
    if (!user) throw new Error('Sign in as an admin to continue.');
    if (!challenge) throw new Error('Complete the admin security check first.');
    try {
      return await apiFetch<T>(path, { method, user, body, turnstileToken: challenge });
    } finally { resetChallenge(); }
  }, [user, challenge]);

  const load = useCallback(async () => {
    if (!user || !sessionReady || !profile?.isAdmin) return;
    setLoading(true); setError('');
    try {
      if (tab === 'overview') {
        const result = await apiFetch('/api/admin/overview', { user }); setOverview(result);
      } else if (tab === 'users') {
        const result = await apiFetch(`/api/admin/users?q=${encodeURIComponent(submittedQuery)}`, { user }); setData(result);
      } else if (tab === 'subdomains') {
        const result = await apiFetch(`/api/admin/subdomains?q=${encodeURIComponent(submittedQuery)}`, { user }); setData(result);
      } else if (tab === 'payments') {
        const result = await apiFetch(`/api/admin/payments?q=${encodeURIComponent(submittedQuery)}`, { user }); setData(result);
      } else if (tab === 'reports') {
        const result = await apiFetch('/api/admin/reports', { user }); setData(result);
      } else if (tab === 'settings') {
        const result = await apiFetch('/api/admin/settings', { user }); setData(result);
      } else if (tab === 'activity') {
        const result = await apiFetch('/api/admin/activity', { user }); setData(result);
      } else if (tab === 'guides') {
        const result = await apiFetch('/api/guides/screenshots', { user }); setData(result);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load admin data.'); }
    finally { setLoading(false); }
  }, [user, profile, sessionReady, tab, submittedQuery]);

  useEffect(() => { void load(); }, [load]);

  if (!user) return <main className="inner-page admin-login-state"><div className="login-prompt card-3d"><span className="admin-shield"><ShieldCheck size={25} /></span><span className="eyebrow"><span className="eyebrow-dot" />PROTECTED AREA</span><h1>Admin sign-in.</h1><p>Sign in with a Google email that is on the server-side admin allowlist.</p><button className="button button-primary" onClick={openLogin}>Continue with Google <ArrowRight size={16} /></button></div></main>;
  if (!sessionReady) return <main className="inner-page admin-login-state"><div className="login-prompt card-3d"><span className="admin-shield"><ShieldCheck size={25} /></span><h1>Finish secure sign-in.</h1><p>Complete Google sign-in to check the protected admin allowlist.</p><button className="button button-primary" onClick={openLogin}>Continue sign-in <ArrowRight size={16} /></button></div></main>;
  if (!profile?.isAdmin) return <main className="inner-page admin-login-state"><div className="login-prompt card-3d"><span className="admin-shield"><Ban size={25} /></span><span className="eyebrow"><span className="eyebrow-dot" />NOT ALLOW-LISTED</span><h1>Admin access required.</h1><p>This Google account is not on the server-side admin email list.</p></div></main>;

  const onSearch = (event: FormEvent) => { event.preventDefault(); setSubmittedQuery(query.trim()); };
  const afterAction = async (message: string) => {
    if (message.startsWith('__ERROR__')) { notify(message.slice(9), 'error'); return; }
    notify(message); await load();
  };

  return <main className="inner-page admin-page"><div className="admin-page-head"><div><span className="eyebrow"><span className="eyebrow-dot" />FREE LELO CONTROL ROOM</span><h1>Admin <span>panel.</span></h1><p>Signed in as {user.email}. Server-side allowlist active.</p></div><div className="admin-security"><ShieldCheck size={17} /><span>Protected admin session</span></div></div>
    <div className="admin-layout"><aside className="admin-sidebar"><div className="admin-sidebar-label">WORKSPACE</div>{TAB_ITEMS.map((item) => <button key={item.key} className={`admin-nav-item ${tab === item.key ? 'active' : ''}`} onClick={() => { setTab(item.key); setError(''); setData(null); }}><item.icon size={17} /><span>{item.label}</span><ChevronRight size={14} /></button>)}<div className="admin-sidebar-note"><ShieldCheck size={16} /><span>All changes are recorded in the admin activity log.</span></div></aside>
    <section className="admin-main"><div className="admin-panel-top"><div><h2>{TAB_ITEMS.find((item) => item.key === tab)?.label}</h2><span>Manage {tab === 'overview' ? 'Free Lelo at a glance' : tab === 'settings' ? 'site settings and server-stored credentials' : tab}.</span></div><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? 'spin-icon' : ''} />Refresh</button></div>
      <div className="challenge-card admin-challenge"><span className="challenge-label">Admin security check · used for changes</span><TurnstileWidget action="admin" onToken={setChallenge} resetKey={resetKey} /></div>
      {error ? <AdminError text={error} retry={() => void load()} /> : loading && !data && tab !== 'overview' ? <AdminLoading /> : null}
      {!error && tab === 'overview' && <Overview data={overview} loading={loading} />}
      {!error && tab === 'users' && <UsersTab data={data} callAction={callAction} afterAction={afterAction} query={query} setQuery={setQuery} onSearch={onSearch} />}
      {!error && tab === 'subdomains' && <SubdomainsTab data={data} callAction={callAction} afterAction={afterAction} query={query} setQuery={setQuery} onSearch={onSearch} notify={notify} />}
      {!error && tab === 'payments' && <PaymentsTab data={data} callAction={callAction} afterAction={afterAction} query={query} setQuery={setQuery} onSearch={onSearch} />}
      {!error && tab === 'reports' && <ReportsTab data={data} callAction={callAction} afterAction={afterAction} />}
      {!error && tab === 'settings' && <SettingsTab data={data} callAction={callAction} afterAction={afterAction} notify={notify} />}
      {!error && tab === 'guides' && <GuidesTab data={data} callAction={callAction} afterAction={afterAction} notify={notify} />}
      {!error && tab === 'activity' && <ActivityTab data={data} />}
    </section></div>
  </main>;
}

function Overview({ data, loading }: { data: any; loading: boolean }) {
  if (loading && !data) return <AdminLoading />;
  const totals = data?.totals || {};
  return <div className="admin-overview"><div className="admin-stat-grid"><div className="admin-stat-card"><span><Users size={15} />TOTAL USERS</span><strong>{totals.users ?? '—'}</strong><small>Google-authenticated accounts</small></div><div className="admin-stat-card"><span><Globe2 size={15} />ACTIVE SUBDOMAINS</span><strong>{totals.activeSubdomains ?? '—'}</strong><small>{totals.subdomains ?? 0} non-deleted in system</small></div><div className="admin-stat-card"><span><CircleDollarSign size={15} />VERIFIED REVENUE</span><strong>{money(totals.revenuePaise || 0)}</strong><small>server-confirmed payments only</small></div><div className="admin-stat-card"><span><ShieldAlert size={15} />OPEN REPORTS</span><strong>{totals.openReports ?? '—'}</strong><small>abuse reports needing review</small></div></div><div className="admin-overview-box"><div className="admin-overview-title"><div><h3>Recent admin actions</h3><span>Every protected change is auditable.</span></div><Activity size={18} /></div>{(data?.recentActivity || []).length ? <div className="admin-activity-list">{data.recentActivity.map((item: any) => <div className="admin-activity-row" key={item.id}><span className="activity-dot" /><span><b>{item.action}</b><small>{item.target_type}{item.target_id ? ` · ${item.target_id}` : ''}</small></span><time>{formatDate(item.created_at)}</time></div>)}</div> : <div className="admin-empty">No admin actions logged yet.</div>}</div></div>;
}

function SearchToolbar({ query, setQuery, onSearch, placeholder = 'Search…' }: { query: string; setQuery: (value: string) => void; onSearch: (event: FormEvent) => void; placeholder?: string }) {
  return <form className="admin-searchbar" onSubmit={onSearch}><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={placeholder} /><button className="button button-small button-primary">Search</button></form>;
}

function UsersTab({ data, callAction, afterAction, query, setQuery, onSearch }: any) {
  const users = data?.users || [];
  return <div className="admin-content"><SearchToolbar query={query} setQuery={setQuery} onSearch={onSearch} placeholder="Email, name or user ID" /><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>User</th><th>Subdomains</th><th>Status</th><th>Joined</th><th>Action</th></tr></thead><tbody>{users.map((item: any) => <tr key={item.uid}><td><div className="table-primary">{item.display_name || 'Google user'}</div><div className="table-secondary">{item.email}</div></td><td>{item.active_subdomains || 0} active</td><td><span className={`status-pill ${item.is_banned ? 'status-suspended' : 'status-active'}`}>{item.is_banned ? 'Banned' : 'Active'}</span></td><td>{formatDate(item.created_at)}</td><td><button className={`button button-tiny ${item.is_banned ? 'button-outline' : 'button-danger'}`} onClick={async () => { try { await callAction(`/api/admin/users/${encodeURIComponent(item.uid)}/${item.is_banned ? 'unban' : 'ban'}`); await afterAction(item.is_banned ? 'User unbanned.' : 'User banned.'); } catch (error) { afterActionError(error, afterAction); } }}>{item.is_banned ? 'Unban' : 'Ban user'}</button></td></tr>)}</tbody></table>{!users.length && <div className="admin-empty">No users found.</div>}</div></div>;
}

function SubdomainsTab({ data, callAction, afterAction, query, setQuery, onSearch, notify }: any) {
  const [assignEmail, setAssignEmail] = useState('');
  const [assignName, setAssignName] = useState('');
  const [extendDays, setExtendDays] = useState<Record<string, string>>({});
  const [assignBusy, setAssignBusy] = useState(false);
  const subdomains = data?.subdomains || [];
  const act = async (id: string, action: string, days?: number) => {
    if (!window.confirm(`${titleCase(action)} this subdomain?`)) return;
    try { await callAction(`/api/admin/subdomains/${encodeURIComponent(id)}/action`, 'POST', { action, days }); await afterAction(`Subdomain ${action} complete.`); }
    catch (error) { afterActionError(error, afterAction); }
  };
  const assign = async (event: FormEvent) => {
    event.preventDefault(); setAssignBusy(true);
    try { await callAction('/api/admin/subdomains/assign', 'POST', { email: assignEmail, name: assignName }); setAssignEmail(''); setAssignName(''); await afterAction('Subdomain assigned.'); }
    catch (error) { afterActionError(error, afterAction); }
    finally { setAssignBusy(false); }
  };
  return <div className="admin-content"><div className="admin-inline-form-block"><div className="admin-block-head"><div><h3>Assign manually</h3><span>User must sign in once first. No payment is created.</span></div><span className="manual-badge">ADMIN ACTION</span></div><form className="admin-inline-form" onSubmit={assign}><input className="text-field" type="email" value={assignEmail} onChange={(event) => setAssignEmail(event.target.value)} placeholder="Google account email" required /><input className="text-field" value={assignName} onChange={(event) => setAssignName(event.target.value)} placeholder="subdomain name" minLength={3} maxLength={30} required /><button className="button button-primary button-small" disabled={assignBusy}>{assignBusy ? <span className="spinner" /> : 'Assign domain'}</button></form></div><SearchToolbar query={query} setQuery={setQuery} onSearch={onSearch} placeholder="Subdomain or owner email" />{subdomains.map((domain: any) => <article className="admin-domain-card" key={domain.id}><div className="admin-domain-top"><div><strong>{domain.name}.{data?.rootDomain || 'lf1.in'}</strong><span>{domain.owner_email} · {domain.owner_name || 'Google user'}</span></div><span className={`status-pill status-${domain.status}`}>{titleCase(String(domain.status).replace('_', ' '))}</span></div><div className="admin-domain-meta"><span>Mode: {domain.mode || 'not configured'}</span><span>Expires: {formatDate(domain.expires_at)}</span><span>DNS records: {(domain.records || []).length}</span></div>{(domain.records || []).length > 0 && <div className="admin-dns-preview">{domain.records.map((record: any) => <span key={record.id}><b>{record.type}</b> {record.host} → {record.value}</span>)}</div>}<div className="admin-domain-actions">{domain.status === 'suspended' ? <button className="button button-tiny button-outline" onClick={() => void act(domain.id, 'restore')}>Restore</button> : <button className="button button-tiny button-soft" onClick={() => void act(domain.id, 'suspend')}>Suspend</button>}<div className="admin-extend"><input value={extendDays[domain.id] || '30'} onChange={(event) => setExtendDays((state) => ({ ...state, [domain.id]: event.target.value }))} aria-label="Days to extend" /><span>days</span><button className="button button-tiny button-primary" onClick={() => void act(domain.id, 'extend', Number(extendDays[domain.id] || 30))}>Extend</button></div><button className="button button-tiny button-danger" onClick={() => void act(domain.id, 'delete')}>Delete</button></div></article>)}{!subdomains.length && <div className="admin-empty">No subdomains found.</div>}</div>;
}

function PaymentsTab({ data, callAction, afterAction, query, setQuery, onSearch }: any) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const payments = data?.payments || [];
  return <div className="admin-content"><div className="admin-info-callout"><ShieldCheck size={17} /><span>Manual verify calls ZapUPI’s documented <code>/api/order-status</code> endpoint server-side. This panel does not issue refunds; it stores refund notes only.</span></div><SearchToolbar query={query} setQuery={setQuery} onSearch={onSearch} placeholder="Order ID, domain or email" /><div className="payment-admin-list">{payments.map((payment: any) => <article className="payment-admin-card" key={payment.id}><div className="payment-admin-head"><div><strong>{payment.subdomain_name}.{payment.domain_root || 'lf1.in'}</strong><span>{payment.user_email} · {payment.order_id}</span></div><div className="payment-amount"><strong>{money(payment.amount_paise)}</strong><span className={`status-pill status-${payment.status === 'paid' ? 'active' : payment.status === 'failed' ? 'deleted' : 'pending_payment'}`}>{titleCase(payment.status)}</span></div></div><div className="payment-admin-meta"><span>Type: {payment.payment_type}</span><span>Created: {formatDate(payment.created_at)}</span><span>Txn: {payment.gateway_txn_id || '—'}</span><span>UTR: {payment.utr || '—'}</span><span>Env: {payment.environment || '—'}</span></div>{payment.refund_note && <div className="refund-note-display"><b>Refund note:</b> {payment.refund_note}</div>}<div className="payment-admin-actions">{payment.status === 'pending' || payment.status === 'review' ? <button className="button button-small button-primary" onClick={async () => { try { const result = await callAction(`/api/admin/payments/${encodeURIComponent(payment.id)}/verify`); await afterAction(`Payment check: ${result.status}.`); } catch (error) { afterActionError(error, afterAction); } }}>Verify via ZapUPI <ArrowRight size={14} /></button> : null}<div className="refund-note-form"><input value={notes[payment.id] ?? payment.refund_note ?? ''} onChange={(event) => setNotes((state) => ({ ...state, [payment.id]: event.target.value }))} placeholder="Refund / admin note" maxLength={1000} /><button className="button button-tiny button-outline" onClick={async () => { try { await callAction(`/api/admin/payments/${encodeURIComponent(payment.id)}/refund-note`, 'POST', { note: notes[payment.id] || payment.refund_note || 'Reviewed; no refund note.' }); await afterAction('Payment note saved.'); } catch (error) { afterActionError(error, afterAction); } }}>Save note</button></div></div></article>)}{!payments.length && <div className="admin-empty">No payments found.</div>}</div></div>;
}

function ReportsTab({ data, callAction, afterAction }: any) {
  const reports = data?.reports || [];
  return <div className="admin-content"><div className="admin-info-callout"><ShieldAlert size={17} /><span>Check the report details before suspending. “Suspend” removes the subdomain’s DNS records in Cloudflare and blocks its owner from editing them.</span></div><div className="report-admin-list">{reports.map((report: any) => <article className="report-admin-card" key={report.id}><div className="report-admin-head"><div><span className="report-category-pill">{titleCase(report.category)}</span><strong>{report.subdomain_name}.lf1.in</strong></div><span className={`status-pill status-${report.status === 'open' ? 'pending_payment' : report.status === 'actioned' ? 'suspended' : 'active'}`}>{titleCase(report.status)}</span></div><p>{report.description}</p><div className="report-admin-meta"><span>Received {formatDate(report.created_at)}</span>{report.contact_email && <span>Contact: {report.contact_email}</span>}{report.screenshot_url && <a href={report.screenshot_url} target="_blank" rel="noreferrer">View screenshot <ArrowRight size={13} /></a>}</div>{report.admin_notes && <div className="refund-note-display"><b>Admin notes:</b> {report.admin_notes}</div>}<div className="report-admin-actions"><button className="button button-tiny button-outline" onClick={async () => { try { await callAction(`/api/admin/reports/${encodeURIComponent(report.id)}/action`, 'POST', { action: 'review' }); await afterAction('Report marked reviewed.'); } catch (error) { afterActionError(error, afterAction); } }}>Mark reviewed</button><button className="button button-tiny button-danger" onClick={async () => { if (!window.confirm(`Suspend ${report.subdomain_name}.lf1.in and remove its DNS entries?`)) return; try { await callAction(`/api/admin/reports/${encodeURIComponent(report.id)}/action`, 'POST', { action: 'suspend', notes: 'Suspended from abuse review.' }); await afterAction('Subdomain suspended and report actioned.'); } catch (error) { afterActionError(error, afterAction); } }}>Suspend subdomain</button><button className="button button-tiny button-quiet" onClick={async () => { try { await callAction(`/api/admin/reports/${encodeURIComponent(report.id)}/action`, 'POST', { action: 'close' }); await afterAction('Report closed.'); } catch (error) { afterActionError(error, afterAction); } }}>Close</button></div></article>)}{!reports.length && <div className="admin-empty">No abuse reports to review.</div>}</div></div>;
}

function SettingsTab({ data, callAction, afterAction, notify }: any) {
  const [form, setForm] = useState<any>(null);
  const [busyUpload, setBusyUpload] = useState('');
  useEffect(() => { if (data) setForm({ ...data, priceRupees: (data.pricePaise / 100).toFixed(2), reservedNamesText: (data.reservedNames || []).join('\n'), offensiveWordsText: (data.offensiveWords || []).join('\n'), zapupiKey: '', imgbbApiKey: '' }); }, [data]);
  if (!form) return <AdminLoading />;
  const change = (key: string, value: unknown) => setForm((current: any) => ({ ...current, [key]: value }));
  const upload = async (event: FormEvent<HTMLInputElement>, field: string, purpose: string) => {
    const input = event.currentTarget;
    const file = input.files?.[0]; if (!file) return;
    const payload = new FormData(); payload.set('file', file); payload.set('purpose', purpose);
    setBusyUpload(field);
    try { const result = await callAction('/api/admin/upload-image', 'POST', payload); change(field, result.imageUrl); notify('Image uploaded to imgbb. Save settings to publish it.'); }
    catch (error) { notify(error instanceof Error ? error.message : 'Image upload failed.', 'error'); }
    finally { setBusyUpload(''); input.value = ''; }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await callAction('/api/admin/settings', 'PUT', {
        siteName: form.siteName,
        priceRupees: form.priceRupees,
        validityDays: Number(form.validityDays),
        maxRecords: Number(form.maxRecords),
        reservedNames: form.reservedNamesText,
        offensiveWords: form.offensiveWordsText,
        logoUrl: form.logoUrl || '',
        announcementText: form.announcementText || '',
        announcementImageUrl: form.announcementImageUrl || '',
        zapupiKey: form.zapupiKey || '',
        imgbbApiKey: form.imgbbApiKey || '',
      });
      setForm((current: any) => ({ ...current, ...result, priceRupees: (result.pricePaise / 100).toFixed(2), reservedNamesText: (result.reservedNames || []).join('\n'), offensiveWordsText: (result.offensiveWords || []).join('\n'), zapupiKey: '', imgbbApiKey: '' }));
      notify('Settings saved. Secret keys remain encrypted on the server.');
    } catch (error) { notify(error instanceof Error ? error.message : 'Could not save settings.', 'error'); }
  };
  return <form className="admin-content admin-settings-form" onSubmit={save}><div className="admin-info-callout"><ShieldCheck size={17} /><span>Gateway and imgbb credentials are encrypted in D1 using the server-only <code>SETTINGS_ENCRYPTION_KEY</code>. Only a masked value is returned to this browser.</span></div><div className="settings-section"><div className="settings-section-title"><h3>Site & pricing</h3><span>Public details and checkout amount</span></div><div className="settings-grid"><div className="field-group"><label>Site name</label><input className="text-field" value={form.siteName || ''} onChange={(event) => change('siteName', event.target.value)} maxLength={40} /></div><div className="field-group"><label>Price per subdomain (INR)</label><input className="text-field" type="number" min="1" max="10000" step="0.01" value={form.priceRupees} onChange={(event) => change('priceRupees', event.target.value)} /></div><div className="field-group"><label>Validity (days)</label><input className="text-field" type="number" min="30" max="3650" value={form.validityDays} onChange={(event) => change('validityDays', event.target.value)} /></div><div className="field-group"><label>Max DNS records per subdomain</label><input className="text-field" type="number" min="1" max="50" value={form.maxRecords} onChange={(event) => change('maxRecords', event.target.value)} /></div></div></div><div className="settings-section"><div className="settings-section-title"><h3>Names and abuse filters</h3><span>One value per line; reserved names are exact matches.</span></div><div className="settings-grid settings-textareas"><div className="field-group"><label>Reserved names</label><textarea rows={7} value={form.reservedNamesText} onChange={(event) => change('reservedNamesText', event.target.value)} placeholder="www\nmail\nadmin" /></div><div className="field-group"><label>Blocked words (substring match)</label><textarea rows={7} value={form.offensiveWordsText} onChange={(event) => change('offensiveWordsText', event.target.value)} placeholder="Add words you do not allow" /></div></div></div><div className="settings-section"><div className="settings-section-title"><h3>Branding & announcement</h3><span>Uploaded images go through the server to imgbb.</span></div><div className="settings-grid"><div className="field-group"><label>Logo image URL</label><input className="text-field" value={form.logoUrl || ''} onChange={(event) => change('logoUrl', event.target.value)} placeholder="Upload a logo or paste an imgbb URL" /><label className="upload-button-label"><UploadCloud size={15} />{busyUpload === 'logoUrl' ? 'Uploading…' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => void upload(event, 'logoUrl', 'logo')} /></label></div><div className="field-group"><label>Announcement text</label><input className="text-field" value={form.announcementText || ''} onChange={(event) => change('announcementText', event.target.value)} maxLength={240} placeholder="Optional short site banner message" /></div><div className="field-group full-field"><label>Announcement image URL</label><input className="text-field" value={form.announcementImageUrl || ''} onChange={(event) => change('announcementImageUrl', event.target.value)} placeholder="Optional imgbb image" /><label className="upload-button-label"><UploadCloud size={15} />{busyUpload === 'announcementImageUrl' ? 'Uploading…' : 'Upload banner'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => void upload(event, 'announcementImageUrl', 'banner')} /></label></div></div></div><div className="settings-section"><div className="settings-section-title"><h3>Payment & image provider secrets</h3><span>Leave blank to keep the saved key. Never returned unmasked.</span></div><div className="settings-grid"><div className="field-group"><label>ZapUPI key {form.zapupiConfigured ? <span className="configured-label"><CheckCircle2 size={13} />Configured · {form.zapupiKeyMasked}</span> : <span className="missing-label">Not configured</span>}</label><input className="text-field secret-field" type="password" value={form.zapupiKey || ''} onChange={(event) => change('zapupiKey', event.target.value)} placeholder={form.zapupiKeyMasked || 'Enter ZapUPI key'} autoComplete="new-password" /></div><div className="field-group"><label>imgbb API key {form.imgbbConfigured ? <span className="configured-label"><CheckCircle2 size={13} />Configured · {form.imgbbKeyMasked}</span> : <span className="missing-label">Not configured</span>}</label><input className="text-field secret-field" type="password" value={form.imgbbApiKey || ''} onChange={(event) => change('imgbbApiKey', event.target.value)} placeholder={form.imgbbKeyMasked || 'Enter imgbb API key'} autoComplete="new-password" /></div></div><div className="admin-info-callout small-callout"><AlertCircle size={16} /><span>Cloudflare API token and zone ID are configured as Worker secrets. They are intentionally not editable from the browser panel.</span></div></div><button className="button button-primary settings-save" type="submit"><CheckCircle2 size={16} />Save settings</button></form>;
}

function GuidesTab({ data, callAction, afterAction, notify }: any) {
  const [provider, setProvider] = useState('vercel');
  const [label, setLabel] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const screenshots: GuideScreenshot[] = data?.screenshots || [];
  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !label.trim()) { notify('Choose a screenshot and add a caption.', 'error'); return; }
    const form = new FormData(); form.set('file', file); form.set('purpose', 'guide'); form.set('provider', provider); form.set('label', label.trim());
    setBusy(true);
    try {
      await callAction('/api/admin/upload-image', 'POST', form);
      setLabel(''); setFile(null); await afterAction(`Screenshot added for ${titleCase(provider)}.`);
    } catch (error) { notify(error instanceof Error ? error.message : 'Could not add screenshot.', 'error'); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Remove this screenshot from the guide?')) return;
    try { await callAction(`/api/admin/guide-screenshots/${encodeURIComponent(id)}`, 'DELETE'); await afterAction('Guide screenshot removed.'); }
    catch (error) { afterActionError(error, afterAction); }
  };
  return <div className="admin-content"><div className="admin-info-callout"><FileImage size={17} /><span>Guide screenshots are uploaded by the Worker to imgbb. The imgbb key remains encrypted in the server-side settings.</span></div><form className="admin-inline-form-block guide-upload-form" onSubmit={upload}><div className="admin-block-head"><div><h3>Add a guide screenshot</h3><span>JPEG, PNG, WebP or GIF · maximum 5 MB</span></div></div><div className="admin-inline-form"><div className="field-group"><label>Provider</label><select className="text-field" value={provider} onChange={(event) => setProvider(event.target.value)}><option value="vercel">Vercel</option><option value="netlify">Netlify</option><option value="hostinger">Hostinger</option><option value="infinityfree">InfinityFree</option></select></div><div className="field-group"><label>Caption</label><input className="text-field" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. Add the custom domain" /></div><label className="upload-button-label"><UploadCloud size={15} />{file ? file.name : 'Choose image'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label><button className="button button-primary button-small" disabled={busy}>{busy ? <span className="spinner" /> : 'Upload & add'}</button></div></form><div className="guide-admin-grid">{screenshots.map((screenshot) => <article className="guide-admin-card" key={screenshot.id}><img src={screenshot.image_url} alt={screenshot.label} draggable={false} /><div><span className="report-category-pill">{titleCase(screenshot.provider)}</span><strong>{screenshot.label}</strong></div><button className="icon-button danger-icon" aria-label="Remove screenshot" onClick={() => void remove(screenshot.id)}><Trash2 size={16} /></button></article>)}{!screenshots.length && <div className="admin-empty">No guide screenshots uploaded yet.</div>}</div></div>;
}

function ActivityTab({ data }: any) {
  const items = data?.activity || [];
  return <div className="admin-content"><div className="admin-info-callout"><Activity size={17} /><span>Admin actions are timestamped. Sensitive credential values are never written to the activity log.</span></div><div className="activity-table">{items.map((item: any) => { let details: any = {}; try { details = JSON.parse(item.details_json || '{}'); } catch { details = {}; } return <article className="activity-log-row" key={item.id}><div className="activity-log-icon"><Activity size={15} /></div><div className="activity-log-body"><strong>{item.action}</strong><span>{item.target_type}{item.target_id ? ` · ${item.target_id}` : ''}</span>{Object.keys(details).length > 0 && <small>{JSON.stringify(details)}</small>}</div><time>{formatDate(item.created_at)}</time></article>; })}{!items.length && <div className="admin-empty">No admin actions logged.</div>}</div></div>;
}

function afterActionError(error: unknown, afterAction: (message: string) => Promise<void>) {
  void afterAction(`__ERROR__${error instanceof Error ? error.message : 'The action could not be completed.'}`);
}
