import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { catalogueOptions, dateLabel, workspaceError, type CatalogueRow } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from '../shared/WorkspaceUI';
import { supportTrust, type SupportContact, type SupportList, type TrustClaim } from '../master/diagnosticsApi';

type Scope = 'default' | 'category' | 'service';
interface SupportForm { scope: Scope; scope_id: string; heading: string; message: string; call_number: string; whatsapp_number: string; email: string; working_hours: string; is_active: boolean; reason: string; }
interface ClaimForm { id: number | null; scope: Scope; scope_id: string; label: string; value: string; evidence: string; expires_at: string; sort_order: string; reason: string; }
const blankSupport: SupportForm = { scope: 'default', scope_id: '', heading: 'Need help with this service?', message: '', call_number: '', whatsapp_number: '', email: '', working_hours: '', is_active: true, reason: '' };
const blankClaim: ClaimForm = { id: null, scope: 'default', scope_id: '', label: '', value: '', evidence: '', expires_at: '', sort_order: '0', reason: '' };

function ScopePicker({ scope, scopeId, onChange, categories, services }: { scope: Scope; scopeId: string; onChange: (scope: Scope, scopeId: string) => void; categories: CatalogueRow[]; services: CatalogueRow[] }) {
  const options = scope === 'category' ? categories : scope === 'service' ? services : [];
  return <>
    <label>Applies to<select value={scope} onChange={event => onChange(event.target.value as Scope, '')}><option value="default">All services (default)</option><option value="category">A category</option><option value="service">One service</option></select></label>
    {scope !== 'default' && <label>{scope === 'category' ? 'Category' : 'Service'}<select value={scopeId} onChange={event => onChange(scope, event.target.value)}><option value="">Choose…</option>{options.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
  </>;
}

/** Service support contacts and trust statistics. Customers see only approved entries. */
export default function SupportTrustPage() {
  const [support, setSupport] = useState<SupportList | null>(null), [claims, setClaims] = useState<TrustClaim[]>([]);
  const [categories, setCategories] = useState<CatalogueRow[]>([]), [services, setServices] = useState<CatalogueRow[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [formError, setFormError] = useState('');
  const [supportForm, setSupportForm] = useState<SupportForm | null>(null), [claimForm, setClaimForm] = useState<ClaimForm | null>(null), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setLoading(true); setError(''); try { const [s, c] = await Promise.all([supportTrust.support(), supportTrust.claims()]); setSupport(s); setClaims(c); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } }, []);
  useEffect(() => { void load(); void catalogueOptions('categories', { scope: 'in_house' }).then(setCategories).catch(() => {}); void catalogueOptions('services', { scope: 'in_house' }).then(setServices).catch(() => {}); }, [load]);

  const act = async (work: () => Promise<unknown>, message: string) => { setBusy(true); setFormError(''); try { await work(); setNotice(message); setSupportForm(null); setClaimForm(null); await load(); } catch (err) { setFormError(workspaceError(err)); } finally { setBusy(false); } };
  const editSupport = (row: SupportContact) => setSupportForm({ scope: row.scope, scope_id: row.scope_id ? String(row.scope_id) : '', heading: row.heading, message: row.message || '', call_number: row.call_number || '', whatsapp_number: row.whatsapp_number || '', email: row.email || '', working_hours: row.working_hours || '', is_active: Boolean(Number(row.is_active)), reason: '' });
  const editClaim = (row: TrustClaim) => setClaimForm({ id: row.id, scope: row.scope, scope_id: row.scope_id ? String(row.scope_id) : '', label: row.label, value: row.value, evidence: row.evidence, expires_at: row.expires_at ? String(row.expires_at).slice(0, 10) : '', sort_order: String(row.sort_order ?? 0), reason: '' });
  const ask = (text: string) => window.prompt(text)?.trim() || '';

  if (error) return <div className="sm-workspace"><ErrorState message={error} retry={() => void load()} /></div>;
  if (loading || !support) return <div className="sm-workspace"><LoadingState /></div>;
  return <div className="sm-workspace">
    <PageHeader eyebrow="Service settings" title="Support & trust" description="Support contacts shown on service pages (service → category → default) and evidenced trust statistics. Every change is a draft until another Service Manager or an admin approves it."><button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} />Refresh</button></PageHeader>
    {notice && <p role="status" className="sm-notice">{notice}</p>}

    <section className="sm-panel">
      <div className="sm-toolbar"><strong>Support contacts</strong><button className="sm-btn sm-primary" onClick={() => { setFormError(''); setSupportForm({ ...blankSupport }); }}>Add or replace a contact</button></div>
      <p className="sm-help">No online/offline status is shown to customers — there is no live availability source. Only numbers you enter here are used; nothing is filled in automatically.{support.company_contact && (support.company_contact.phone || support.company_contact.email) ? ` Company settings list ${[support.company_contact.phone, support.company_contact.email].filter(Boolean).join(' · ')} — use them only if they are the right service support channel.` : ''}</p>
      {support.contacts.length ? <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Applies to</th><th>Heading</th><th>Channels</th><th>Hours</th><th>Status</th><th>Approval</th><th /></tr></thead><tbody>
        {support.contacts.map(row => <tr key={row.id}><td>{row.scope_name}</td><td><strong>{row.heading}</strong>{row.message && <small>{row.message}</small>}</td>
          <td><small>{[row.call_number && `Call ${row.call_number}`, row.whatsapp_number && `WhatsApp ${row.whatsapp_number}`, row.email].filter(Boolean).join(' · ')}</small></td><td><small>{row.working_hours || '—'}</small></td>
          <td>{Number(row.is_active) ? 'Active' : 'Inactive'}</td>
          <td><StatusBadge status={row.approval_status} />{row.approval_status === 'approved' ? <small>{row.approved_by_name || '—'} · {dateLabel(row.approved_at || undefined)}</small> : <small>Edited by {row.updated_by_name || '—'} · not shown to customers</small>}</td>
          <td className="sm-actions"><button className="sm-btn" onClick={() => editSupport(row)}>Edit</button>{row.approval_status === 'draft' && <button className="sm-btn sm-primary" disabled={busy} onClick={() => { const reason = ask('Approval note (checked numbers and hours):'); if (reason) void act(() => supportTrust.approveSupport(row.id, reason), 'Support contact approved.'); }}>Approve</button>}</td></tr>)}
      </tbody></table></div> : <EmptyState title="No support contact configured" description="Customers see no support contact until one is saved and approved." />}
      {supportForm && <div className="sm-form">
        <ScopePicker scope={supportForm.scope} scopeId={supportForm.scope_id} categories={categories} services={services} onChange={(scope, scope_id) => setSupportForm({ ...supportForm, scope, scope_id })} />
        <label>Heading<input maxLength={120} value={supportForm.heading} onChange={event => setSupportForm({ ...supportForm, heading: event.target.value })} /></label>
        <label>Description (optional)<textarea rows={2} maxLength={500} value={supportForm.message} onChange={event => setSupportForm({ ...supportForm, message: event.target.value })} /></label>
        <label>Call number<input inputMode="tel" value={supportForm.call_number} onChange={event => setSupportForm({ ...supportForm, call_number: event.target.value })} /></label>
        <label>WhatsApp number (mobile)<input inputMode="tel" value={supportForm.whatsapp_number} onChange={event => setSupportForm({ ...supportForm, whatsapp_number: event.target.value })} /></label>
        <label>E-mail<input type="email" value={supportForm.email} onChange={event => setSupportForm({ ...supportForm, email: event.target.value })} /></label>
        <label>Working hours (e.g. Mon–Sat, 10 AM – 7 PM)<input maxLength={150} value={supportForm.working_hours} onChange={event => setSupportForm({ ...supportForm, working_hours: event.target.value })} /></label>
        <label className="sm-checkbox"><input type="checkbox" checked={supportForm.is_active} onChange={event => setSupportForm({ ...supportForm, is_active: event.target.checked })} />Active</label>
        <label>Change reason<textarea rows={2} maxLength={500} value={supportForm.reason} onChange={event => setSupportForm({ ...supportForm, reason: event.target.value })} /></label>
        {formError && <p className="sm-error" role="alert">{formError}</p>}
        <div className="sm-actions"><button className="sm-btn" onClick={() => setSupportForm(null)}>Cancel</button><button className="sm-btn sm-primary" disabled={busy} onClick={() => void act(() => supportTrust.saveSupport({ ...supportForm, scope_id: supportForm.scope_id || null }), 'Saved as draft. It needs approval before customers see it.')}>Save draft</button></div>
      </div>}
    </section>

    <section className="sm-panel">
      <div className="sm-toolbar"><strong>Trust statistics</strong><button className="sm-btn sm-primary" onClick={() => { setFormError(''); setClaimForm({ ...blankClaim }); }}>Add statistic</button></div>
      <p className="sm-help">Each statistic needs evidence (report, data source or document). Absolute guarantees are refused. Only approved, unexpired statistics are shown; with none, the app hides the section. Legacy free-text statistics are no longer shown.</p>
      {claims.length ? <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Applies to</th><th>Statistic</th><th>Evidence</th><th>Expiry</th><th>Status</th><th /></tr></thead><tbody>
        {claims.map(row => <tr key={row.id}><td>{row.scope_name}</td><td><strong>{row.value}</strong><small>{row.label}</small></td><td><small>{row.evidence}</small></td><td>{row.expires_at ? String(row.expires_at).slice(0, 10) : '—'}</td>
          <td><StatusBadge status={row.status} />{row.status === 'approved' && <small>{row.approved_by_name || '—'} · {dateLabel(row.approved_at || undefined)}</small>}</td>
          <td className="sm-actions"><button className="sm-btn" onClick={() => editClaim(row)}>Edit</button>
            {row.status === 'draft' && <><button className="sm-btn sm-primary" disabled={busy} onClick={() => { const reason = ask('Approval note (evidence checked):'); if (reason) void act(() => supportTrust.reviewClaim(row.id, 'approve', reason), 'Statistic approved.'); }}>Approve</button><button className="sm-btn" disabled={busy} onClick={() => { const reason = ask('Why is it rejected?'); if (reason) void act(() => supportTrust.reviewClaim(row.id, 'reject', reason), 'Statistic rejected.'); }}>Reject</button></>}
            {row.status === 'approved' && <button className="sm-btn" disabled={busy} onClick={() => { const reason = ask('Why is it retired?'); if (reason) void act(() => supportTrust.reviewClaim(row.id, 'retire', reason), 'Statistic retired.'); }}>Retire</button>}</td></tr>)}
      </tbody></table></div> : <EmptyState title="No trust statistics" description="The trust section stays hidden in the app until a statistic is approved." />}
      {claimForm && <div className="sm-form">
        <ScopePicker scope={claimForm.scope} scopeId={claimForm.scope_id} categories={categories} services={services} onChange={(scope, scope_id) => setClaimForm({ ...claimForm, scope, scope_id })} />
        <label>Value shown (e.g. 1,200+)<input maxLength={60} value={claimForm.value} onChange={event => setClaimForm({ ...claimForm, value: event.target.value })} /></label>
        <label>Label (e.g. returns filed in FY 2025-26)<input maxLength={120} value={claimForm.label} onChange={event => setClaimForm({ ...claimForm, label: event.target.value })} /></label>
        <label>Evidence<textarea rows={2} maxLength={500} value={claimForm.evidence} onChange={event => setClaimForm({ ...claimForm, evidence: event.target.value })} /></label>
        <label>Expires on (optional)<input type="date" value={claimForm.expires_at} onChange={event => setClaimForm({ ...claimForm, expires_at: event.target.value })} /></label>
        <label>Order<input type="number" value={claimForm.sort_order} onChange={event => setClaimForm({ ...claimForm, sort_order: event.target.value })} /></label>
        <label>Change reason<textarea rows={2} maxLength={500} value={claimForm.reason} onChange={event => setClaimForm({ ...claimForm, reason: event.target.value })} /></label>
        {formError && <p className="sm-error" role="alert">{formError}</p>}
        <div className="sm-actions"><button className="sm-btn" onClick={() => setClaimForm(null)}>Cancel</button><button className="sm-btn sm-primary" disabled={busy} onClick={() => void act(() => supportTrust.saveClaim(claimForm.id, { ...claimForm, scope_id: claimForm.scope_id || null, expires_at: claimForm.expires_at || null, sort_order: Number(claimForm.sort_order) || 0 }), 'Saved as draft. It needs approval before customers see it.')}>Save draft</button></div>
      </div>}
    </section>
  </div>;
}
