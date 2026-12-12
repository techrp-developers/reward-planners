import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { inr, workspaceApi, workspaceError } from '../shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from '../shared/WorkspaceUI';

interface BundleItem { id: number; service_name: string; variant_title: string; price: string; individual_payable: string | null; is_required: number; }
export interface BundlePricing { id: number; name: string; type: string; status: number; bundle_price: string | null; original_price: string | null; checkout_full_price: string; individual_total: string | null; listed_matches_checkout: boolean; difference: string | null; version: string; items: BundleItem[]; }
type Mode = 'listing_to_checkout' | 'distribute_total' | 'item_prices';

export default function BundlePricingPage() {
  const [rows, setRows] = useState<BundlePricing[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [editing, setEditing] = useState<BundlePricing | null>(null);
  const load = useCallback(async () => { setLoading(true); setError(''); try { setRows((await api.get(`${workspaceApi}/bundles/pricing`)).data.data); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } }, []);
  useEffect(() => { void load(); }, [load]);
  const mismatched = rows.filter(row => Number(row.status) === 1 && !row.listed_matches_checkout).length;
  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Bundle pricing" description="Checkout charges the sum of each bundle's item prices. The listed bundle price must match it. Resolve differences with the price your business has approved."><button className="sm-btn" onClick={() => void load()} disabled={loading}><RefreshCw size={15} />Refresh</button></PageHeader>
    {mismatched > 0 && <div className="sm-notice" role="status"><strong>{mismatched} live bundle{mismatched > 1 ? 's' : ''}</strong> advertise a price different from what checkout charges. Customers currently pay the checkout amount.</div>}
    {notice && <p className="sm-notice" role="status">{notice}</p>}
    <section className="sm-panel">{error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <div className="sm-table-wrap"><table className="sm-table">
      <thead><tr><th>Bundle</th><th>Listed price</th><th>Checkout charges</th><th>Individual total</th><th>Difference</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td><strong>{row.name}</strong><small>{row.type} · {row.items.length} services</small></td>
        <td>{row.bundle_price ? inr(row.bundle_price) : '—'}{row.original_price && <small>Compare at {inr(row.original_price)}</small>}</td>
        <td>{inr(row.checkout_full_price)}<small>{row.type === 'custom' ? 'when every service is selected' : 'fixed bundle'}</small></td>
        <td>{row.individual_total ? inr(row.individual_total) : '—'}{row.individual_total && row.individual_total === row.checkout_full_price && <small className="sm-error-text">No bundle discount at checkout</small>}</td>
        <td>{row.listed_matches_checkout ? 'Matches' : <span className="sm-error-text">{row.difference?.startsWith('-') ? `Listed ${inr(row.difference.slice(1))} below checkout` : `Listed ${inr(row.difference)} above checkout`}</span>}</td>
        <td><StatusBadge status={Number(row.status)} /></td>
        <td><button className="sm-btn" disabled={!row.items.length} onClick={() => setEditing(row)}>Reconcile</button></td>
      </tr>)}</tbody></table>{!rows.length && <EmptyState title="No bundles" />}</div>}</section>
    {editing && <ReconcileDrawer bundle={editing} onClose={() => setEditing(null)} onSaved={saved => { setEditing(null); setNotice(`${saved.name}: listed ${inr(saved.bundle_price)}, checkout ${inr(saved.checkout_full_price)}. Recorded in Activity Logs.`); void load(); }} />}
  </div>;
}

function ReconcileDrawer({ bundle, onClose, onSaved }: { bundle: BundlePricing; onClose: () => void; onSaved: (saved: BundlePricing) => void }) {
  const [mode, setMode] = useState<Mode>('distribute_total'), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { mode, version: bundle.version, reason: form.get('reason'), approval_reference: form.get('approval_reference'), confirm_live_change: form.get('confirm') === 'on', original_price: form.get('original_price') };
    if (mode === 'distribute_total') body.approved_total = form.get('approved_total');
    if (mode === 'item_prices') body.items = bundle.items.map(item => ({ id: item.id, price: form.get(`item_${item.id}`) }));
    try { onSaved((await api.patch(`${workspaceApi}/bundles/${bundle.id}/pricing`, body)).data.data); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <Drawer title={`Reconcile ${bundle.name}`} onClose={onClose}><form className="sm-form" onSubmit={event => void submit(event)}>
    <div className="sm-notice">Listed {bundle.bundle_price ? inr(bundle.bundle_price) : '—'} · checkout {inr(bundle.checkout_full_price)} · individual total {bundle.individual_total ? inr(bundle.individual_total) : '—'}. After saving, the listed price always equals what checkout charges.</div>
    <fieldset><legend>Which amount is approved?</legend>
      <label className="sm-checkbox"><input type="radio" name="mode" checked={mode === 'distribute_total'} onChange={() => setMode('distribute_total')} />An approved bundle price — split it across the services so checkout charges exactly that amount</label>
      <label className="sm-checkbox"><input type="radio" name="mode" checked={mode === 'listing_to_checkout'} onChange={() => setMode('listing_to_checkout')} />The checkout amount ({inr(bundle.checkout_full_price)}) — update the listed price to match</label>
      <label className="sm-checkbox"><input type="radio" name="mode" checked={mode === 'item_prices'} onChange={() => setMode('item_prices')} />Set each service's bundle price</label>
    </fieldset>
    {mode === 'distribute_total' && <label>Approved bundle price (INR)<input name="approved_total" type="number" min="1" step="0.01" required defaultValue={bundle.bundle_price || ''} /></label>}
    {mode === 'distribute_total' && <p className="sm-help">The amount is split in proportion to the current item prices; rounding goes to the last service so the parts add up exactly.</p>}
    {mode === 'item_prices' && <fieldset><legend>Bundle price per service</legend>{bundle.items.map(item => <label key={item.id}>{item.service_name} — {item.variant_title}<small> individually {item.individual_payable ? inr(item.individual_payable) : '—'}</small><input name={`item_${item.id}`} type="number" min="1" step="0.01" required defaultValue={item.price} /></label>)}</fieldset>}
    <label>Compare-at (original) price, optional<input name="original_price" type="number" min="0" step="0.01" defaultValue={bundle.original_price || ''} /></label>
    <label>Approval reference (who approved, ticket or email)<input name="approval_reference" required maxLength={120} /></label>
    <input type="hidden" name="reason" value="Bundle pricing updated from Service dashboard" />
    {Number(bundle.status) === 1 && <label className="sm-checkbox"><input type="checkbox" name="confirm" required />This bundle is live. Customers will see and pay the new price immediately.</label>}
    {error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose} disabled={saving}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Apply approved pricing'}</button></footer>
  </form></Drawer>;
}
