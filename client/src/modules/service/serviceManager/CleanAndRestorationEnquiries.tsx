import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { ComponentProps } from 'react';
import { Estimate, ManagePricing } from './CleanRestorationPricing';
import axios from 'axios';
import { FinalBillPanel, PaymentStateBadge, type FinalBill, type PaymentState } from './CleanRestorationFinalBill';
import { api } from '../../../common/api/api';
import { dateLabel, workspaceError } from './shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination, RefreshStatus, StatusBadge } from './shared/WorkspaceUI';
import { operationsInterval, useServiceRead } from './shared/serviceRefresh';

const endpoint = '/admin/essential/clean-and-restoration/enquiries';
const base = '/service/essential/clean-and-restoration/enquiries';
type Answer = { label: string; value: unknown; valueLabels?: string[] };
type Item = { pricingSnapshot?: NonNullable<ComponentProps<typeof Estimate>['items']>[number]['pricingSnapshot']; id: string; categoryName: string; itemName: string; quantity: number; notes?: string; answers: Record<string, Answer>; photos: { url: string }[] };
type Activity = { id: string; activityType: string; staffName?: string; note?: string; fromStatus?: string; toStatus?: string; createdAt: string };
type Enquiry = { pricingSummary?: ComponentProps<typeof Estimate>['summary']; id: string; enquiryNo: string; providerName?: string; serviceTypeName?: string; categoryNames: string; customerName: string; customerMobile: string; status: string; createdAt: string; nextFollowUpAt?: string; cityArea: string; pincode: string; pickupRequired: boolean; customerNotes?: string; addressSnapshot?: Record<string, unknown>; items: Item[]; activities: Activity[]; finalBill?: FinalBill | null; paymentState?: PaymentState; finalAmount?: number | null };
const transitions: Record<string, string[]> = { NEW: ['CONTACTED', 'FOLLOW_UP', 'CLOSED', 'CANCELLED'], CONTACTED: ['FOLLOW_UP', 'CLOSED', 'CANCELLED'], FOLLOW_UP: ['CONTACTED', 'FOLLOW_UP', 'CLOSED', 'CANCELLED'], PAYMENT_PENDING: ['CANCELLED'], PAID: ['CLOSED'], CLOSED: [], CANCELLED: [] };
const name = (s: string) => s.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
const errorMessage = (error: unknown) => axios.isAxiosError(error) && error.response?.status === 403 ? 'You do not have permission to manage these enquiries.' : workspaceError(error);
export function CleanAndRestorationEnquiryList() {
  const [params] = useSearchParams();
  const pricing = params.get('tab') === 'pricing';
  const tabs = <nav className="cp-tabs" aria-label="Clean and Restoration">
    <Link className={pricing ? '' : 'selected'} to={{search: new URLSearchParams([...params].filter(([key]) => key !== 'tab')).toString()}}>Customer Enquiries</Link>
    <Link className={pricing ? 'selected' : ''} to={{search: new URLSearchParams([...params, ['tab', 'pricing']]).toString()}}>Manage Pricing</Link>
  </nav>;
  return <div className="sm-workspace cr-workspace">
    <PageHeader eyebrow="Essential" title="Clean and Restoration" description={pricing ? "Review rates and reward rules before publishing." : "Review enquiries, contact customers and manage follow-ups."} />
    {tabs}
    {pricing ? <ManagePricing /> : <Enquiries />}
  </div>;
}
function Enquiries() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1), status = params.get('status') || '', search = params.get('search') || '', overdue = params.get('overdue') === 'true';
  const [draft, setDraft] = useState(search);
  const filters = { page, limit: 20, status: status || undefined, search: search || undefined, overdueFollowUp: overdue ? 'true' : undefined };
  const query = useServiceRead('cleanAndRestoration', filters, async signal => (await api.get<{ data: { total: number; enquiries: Enquiry[] } }>(endpoint, { params: filters, signal })).data.data, { poll: operationsInterval, keepPrevious: true });
  const data = query.data ?? null, loading = query.isPending;
  const error = !query.data && query.error ? errorMessage(query.error) : '';
  const update = (values: Record<string, string>) => { const next = new URLSearchParams(params); Object.entries(values).forEach(([k, v]) => v ? next.set(k, v) : next.delete(k)); setParams(next); };
  const load = () => query.refetch({ cancelRefetch: false });
  useEffect(() => { setDraft(search); }, [search]);
  return <>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    <section className="sm-panel cr-panel">
      <div className="cr-heading"><div><h2>Enquiries</h2><p>Search and manage Clean and Restoration requests.</p></div>{data && !loading && !error && <span>{data.total.toLocaleString('en-IN')} enquiries</span>}</div>
      <form className="cr-filters" onSubmit={e => { e.preventDefault(); update({ search: draft.trim(), page: '' }); }}>
        <label className="cr-search">Reference or mobile<input placeholder="Search enquiries" value={draft} onChange={e => setDraft(e.target.value)} /></label>
        <button className="sm-btn sm-primary" type="submit">Search</button>
        <label>Status<select value={status} onChange={e => update({ status: e.target.value, page: '' })}><option value="">All statuses</option>{['NEW', 'CONTACTED', 'FOLLOW_UP', 'PAYMENT_PENDING', 'PAID', 'CLOSED', 'CANCELLED'].map(s => <option key={s} value={s}>{name(s)}</option>)}</select></label>
        <label className="cr-check"><input type="checkbox" checked={overdue} onChange={e => update({ overdue: e.target.checked ? 'true' : '', page: '' })} /> Overdue follow-ups</label>
        {(search || status || overdue) && <button className="sm-btn" type="button" onClick={() => { setDraft(''); setParams(new URLSearchParams()); }}>Clear filters</button>}
      </form>
      {loading ? <LoadingState /> : error ? <ErrorState message={error} retry={() => void load()} /> : !data?.enquiries.length ? <EmptyState title="No enquiries found" description="Try changing your filters or search." /> : <><div className="sm-table-wrap cr-table-wrap"><table className="sm-table cr-table"><thead><tr><th>Enquiry</th><th>Customer</th><th>Provider</th><th>Service</th><th>Estimated pay</th><th>Status</th><th>Payment</th><th>Next follow-up</th><th>Received</th><th>Action</th></tr></thead><tbody>{data.enquiries.map(row => <tr key={row.id}><td><strong>{row.enquiryNo}</strong></td><td><strong>{row.customerName}</strong><small><a href={`tel:${row.customerMobile}`}>{row.customerMobile}</a></small></td><td>{row.providerName || 'Not recorded'}</td><td>{row.serviceTypeName || 'Not recorded'}<small>{row.categoryNames || 'No category recorded'}</small></td><td><Estimate summary={row.pricingSummary} /></td><td><StatusBadge status={row.status} /></td><td><PaymentStateBadge state={row.paymentState} amount={row.finalAmount} /></td><td>{dateLabel(row.nextFollowUpAt)}</td><td>{dateLabel(row.createdAt)}</td><td><Link className="cr-view" to={`${base}/${row.id}?${params.toString()}`}>View enquiry <span aria-hidden="true">→</span></Link></td></tr>)}</tbody></table></div><Pagination page={page} limit={20} total={data.total} onChange={p => update({ page: String(p) })} /></>}
    </section>
  </>;
}
export function CleanAndRestorationEnquiryDetail() {
  const { id } = useParams(); const [params] = useSearchParams(); const [data, setData] = useState<Enquiry | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [loading, setLoading] = useState(true), [pending, setPending] = useState(false), [call, setCall] = useState(''), [note, setNote] = useState(''), [status, setStatus] = useState(''), [date, setDate] = useState('');
  const load = useCallback(async () => { try { const r = await api.get(`${endpoint}/${id}`); setData(r.data.data); setError(''); } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); } }, [id]); useEffect(() => { void load(); }, [load]);
  // Auto refresh (same interval as the list), paused while a form is being edited or saved, so a
  // payment made in the mobile app shows up without reloading.
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (editing || pending) return; const timer = window.setInterval(() => { if (!document.hidden) void load(); }, operationsInterval); return () => window.clearInterval(timer); }, [load, editing, pending]);
  const notifyProvider = async () => {
    if (pending || !window.confirm('Queue WhatsApp alerts for the manual rules matching this enquiry?')) return;
    setPending(true);
    try { setNotice((await api.post(endpoint + '/' + id + '/notify-provider')).data.message); }
    catch (err) { setNotice(errorMessage(err)); }
    finally { setPending(false); }
  };
  const action = async (kind: 'CALL' | 'NOTE' | 'STATUS') => { if (pending) return; setNotice(''); if (kind !== 'STATUS' && !(kind === 'CALL' ? call : note).trim()) { setNotice('Enter a note before saving.'); return; } if (kind === 'STATUS' && (!status || (status === 'FOLLOW_UP' && (!date || new Date(date).getTime() <= Date.now())))) { setNotice('Choose a valid status and a future follow-up time.'); return; } setPending(true); try { if (kind === 'STATUS') await api.patch(`${endpoint}/${id}/status`, { status, ...(status === 'FOLLOW_UP' ? { nextFollowUpAt: new Date(date).toISOString() } : {}) }); else await api.post(`${endpoint}/${id}/activities`, { activityType: kind, note: (kind === 'CALL' ? call : note).trim() }); setCall(''); setNote(''); setStatus(''); setDate(''); await load(); setNotice('Saved successfully.'); } catch (e) { if (axios.isAxiosError(e) && e.response?.status === 409) { await load(); setNotice('This enquiry changed. The latest status is shown; please review it and try again.'); } else setNotice(errorMessage(e)); } finally { setPending(false); } };
  return <div className="sm-workspace cr-detail"><Link to={`${base}?${params.toString()}`}>← Back to enquiries</Link>{loading ? <LoadingState /> : error ? <ErrorState message={error} retry={() => void load()} /> : data && <><PageHeader eyebrow="Clean and Restoration" title={data.enquiryNo} description={`${data.providerName || 'Provider not recorded'} · ${data.serviceTypeName || 'Service'}`}><StatusBadge status={data.status} /><span>Next follow-up: {dateLabel(data.nextFollowUpAt)}</span></PageHeader>{['NEW','CONTACTED','FOLLOW_UP'].includes(data.status) && <button className="sm-btn" disabled={pending} onClick={() => void notifyProvider()}>Notify provider (manual rules)</button>}{notice && <p role="status" className="sm-notice">{notice}</p>}<div className="sm-two-col"><section className="sm-panel"><h2>Customer details</h2><p>{data.customerName} · <a href={`tel:${data.customerMobile}`}>{data.customerMobile}</a></p><p>{data.cityArea}, {data.pincode} · Pickup {data.pickupRequired ? 'required' : 'not required'}</p>{data.addressSnapshot && <p>{Object.values(data.addressSnapshot).filter(Boolean).join(', ')}</p>}<p>{data.customerNotes}</p></section><section className="sm-panel"><h2>Manager actions</h2><label>Log call<textarea value={call} onChange={e => setCall(e.target.value)} /></label><button className="sm-btn" disabled={pending} onClick={() => void action('CALL')}>Log call</button><label>Add note<textarea value={note} onChange={e => setNote(e.target.value)} /></label><button className="sm-btn" disabled={pending} onClick={() => void action('NOTE')}>Add note</button>{transitions[data.status]?.length > 0 && <><label>Update status<select value={status} onChange={e => setStatus(e.target.value)}><option value="">Choose status</option>{transitions[data.status].map(s => <option key={s} value={s}>{s === 'FOLLOW_UP' && data.status === 'FOLLOW_UP' ? 'Reschedule follow-up' : name(s)}</option>)}</select></label>{status === 'FOLLOW_UP' && <label>Follow-up date and time<input type="datetime-local" value={date} onChange={e => setDate(e.target.value)} /></label>}<button className="sm-btn sm-primary" disabled={pending} onClick={() => void action('STATUS')}>Update status</button></>}</section></div><FinalBillPanel endpoint={endpoint} enquiryId={data.id} status={data.status} items={data.items} bill={data.finalBill} paymentState={data.paymentState} estimatePickupFee={(data.pricingSummary as { pickupFee?: number | string | null } | null | undefined)?.pickupFee} onEditingChange={setEditing} onSaved={async message => { await load(); setNotice(message); }} /><section className="sm-panel"><h2>Estimated pricing</h2><Estimate summary={data.pricingSummary} items={data.items} /></section><section className="sm-panel"><h2>Requested items</h2>{data.items.map(item => <article className="sm-list-row" key={item.id}><div><strong>{item.categoryName} · {item.itemName} × {item.quantity}</strong>{Object.entries(item.answers || {}).map(([key, a]) => <p key={key}>{a.label}: {a.valueLabels?.length ? a.valueLabels.join(', ') : String(a.value)}</p>)}<p>{item.notes}</p><div>{item.photos?.map(photo => <a href={photo.url} key={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt="Enquiry attachment" width="100" /></a>)}</div></div></article>)}</section><section className="sm-panel"><h2>Activity history</h2>{data.activities?.length ? data.activities.map(a => <div className="sm-activity" key={a.id}><span className="sm-activity-dot" /><div><strong>{name(a.activityType)} · {a.staffName || 'Staff'}</strong><p>{a.fromStatus && `${name(a.fromStatus)} → ${name(a.toStatus || '')}`}</p><p>{a.note}</p><small>{dateLabel(a.createdAt)}</small></div></div>) : <EmptyState title="No activity yet" />}</section></>}</div>;
}
