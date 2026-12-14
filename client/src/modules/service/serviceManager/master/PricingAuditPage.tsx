import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { catalogueOptions, inr, workspaceError, type CatalogueRow } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../shared/WorkspaceUI';
import { diagnostics, type PricingAudit, type RewardFractionReport, type TaxConfigurationReport } from './diagnosticsApi';

const statusText = { match: 'Matched', mismatch: 'Mismatch', missing: 'Missing', not_compared: 'Not compared' } as const;
const money = (value: string | number | null | undefined) => value == null || value === '' ? '—' : inr(value);

/** Pricing Consistency Audit: what each customer endpoint shows for one variant, against the Service Master engine. */
export default function PricingAuditPage() {
  const [params, setParams] = useSearchParams();
  const [services, setServices] = useState<CatalogueRow[]>([]), [variants, setVariants] = useState<CatalogueRow[]>([]);
  const [audit, setAudit] = useState<PricingAudit | null>(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const serviceId = Number(params.get('service_id')) || 0, variantId = Number(params.get('variant_id')) || 0;

  useEffect(() => { void catalogueOptions('services', { scope: 'in_house' }).then(setServices).catch(err => setError(workspaceError(err))); }, []);
  useEffect(() => { setVariants([]); if (serviceId) void catalogueOptions('variants', { service_id: serviceId }).then(rows => setVariants(rows.filter(row => Number(row.service_id) === serviceId))).catch(err => setError(workspaceError(err))); }, [serviceId]);
  const run = async (id = variantId) => { if (!id) return; setLoading(true); setError(''); try { setAudit(await diagnostics.pricing(id)); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } };
  useEffect(() => { setAudit(null); if (variantId) void run(variantId); }, [variantId]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Pricing consistency audit" description="The amount every customer endpoint returns for one variant, compared with the Service Master engine. There are no per-endpoint overrides: a mismatch means a code path needs fixing.">
      <Link className="sm-btn" to="/service/master">Service Master</Link>
      {variantId > 0 && <button className="sm-btn" onClick={() => void run()}><RefreshCw size={15} />Re-run</button>}
    </PageHeader>
    <section className="sm-panel"><div className="sm-form">
      <label>Service<select value={serviceId || ''} onChange={event => setParams(event.target.value ? { service_id: event.target.value } : {})}><option value="">Choose a service</option>{services.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
      <label>Variant<select value={variantId || ''} disabled={!serviceId} onChange={event => setParams({ service_id: String(serviceId), ...(event.target.value ? { variant_id: event.target.value } : {}) })}><option value="">Choose a variant</option>{variants.map(variant => <option key={variant.id} value={variant.id}>{variant.title || variant.variant_name}</option>)}</select></label>
    </div></section>
    {error ? <ErrorState message={error} retry={variantId ? () => void run() : undefined} /> : loading ? <LoadingState /> : !audit ? <EmptyState title="Choose a service and variant" description="The audit calls Home, category, details, cart, checkout and buy-now pricing for it." /> : <>
      <div role="status" className={audit.result === 'match' ? 'sm-success' : 'sm-error'}><strong>{audit.result === 'match' ? 'All compared surfaces match' : 'Mismatch found'}</strong> — expected payable {money(audit.expected_payable)} for {audit.variant.service_name} · {audit.variant.title}</div>
      <section className="sm-panel"><div className="sm-table-wrap"><table className="sm-table">
        <thead><tr><th>Surface</th><th>Endpoint</th><th>Service price</th><th>MRP</th><th>RP price</th><th>Result</th><th>Notes</th></tr></thead>
        <tbody>{audit.surfaces.map((row, index) => <tr key={index}><td><strong>{row.surface}</strong></td><td><small>{row.endpoint}</small></td><td>{money(row.amount)}</td><td>{row.mrp == null ? '—' : money(String(row.mrp))}{row.mrp != null && Number(row.mrp) !== Number(row.amount) && <small> (strike-through)</small>}</td><td>{row.rp_price ? <>{money(row.rp_price)} <small>{row.rp_redeem_coins} coins</small></> : '—'}</td><td>{statusText[row.status]}</td><td><small>{[row.note, row.mismatched_fields?.length ? `Differs: ${row.mismatched_fields.join(', ')}` : ''].filter(Boolean).join(' · ')}</small></td></tr>)}</tbody>
      </table></div></section>
      <section className="sm-panel"><div className="sm-toolbar"><strong>Breakdown, campaign and rewards</strong></div><div className="sm-table-wrap"><table className="sm-table"><tbody>
        <tr><th>Campaign</th><td>{audit.campaign ? `Live offer ${money(audit.campaign.offer_payable)} (regular ${money(audit.campaign.regular_payable)}${audit.campaign.discount_percent ? `, ${audit.campaign.discount_percent}% off` : ''}) · campaign ${audit.campaign.campaign_id ?? '—'} · content ${audit.campaign.content_id ?? '—'}` : 'No live offer — no strike-through is shown'}</td></tr>
        {audit.mrp?.schema_ready && <tr><th>MRP</th><td>{audit.mrp.status === 'valid' ? `Approved MRP ${money(audit.mrp.approved_mrp)} shown (regular payable ${money(audit.mrp.regular_payable)})` : audit.mrp.status === 'below_regular_price' ? `Approved MRP ${money(audit.mrp.approved_mrp)} is below the regular payable ${money(audit.mrp.regular_payable)} — not shown; correct it in the Service Master` : `No MRP approved — the regular payable ${money(audit.mrp.regular_payable)} is shown as MRP, no strike-through`}{audit.mrp.legacy_original_price && audit.mrp.status === 'not_approved' ? ` · historical original price ${money(audit.mrp.legacy_original_price)} is not used` : ''}</td></tr>}
        {audit.breakdown && Object.entries(audit.breakdown).map(([key, value]) => <tr key={key}><th>{key.replace(/_/g, ' ')}</th><td>{value == null ? '—' : String(value)}</td></tr>)}
        <tr><th>Wallet</th><td>{audit.wallet_capabilities.redemption_enabled || audit.wallet_capabilities.earning_enabled ? `Redemption ${audit.wallet_capabilities.redemption_enabled ? 'on' : 'off'}, earning ${audit.wallet_capabilities.earning_enabled ? 'on' : 'off'}` : audit.wallet_capabilities.unavailable_reason}</td></tr>
        {audit.rewards && <tr><th>Rewards</th><td>Configured: earn {String(audit.rewards.configured_earn_coins)} / redeem up to {String(audit.rewards.configured_max_redeem_coins)} coins · Shown to customers: earn {String(audit.rewards.earn_coins)} / redeem {String(audit.rewards.max_redeem_coins)}</td></tr>}
      </tbody></table></div><p className="sm-help">{audit.note}</p></section>
    </>}
    <ConfigurationChecks />
  </div>;
}

/** Catalogue-wide checks: fractional reward configurations and variants without GST settings. */
function ConfigurationChecks() {
  const [fractions, setFractions] = useState<RewardFractionReport | null>(null), [tax, setTax] = useState<TaxConfigurationReport | null>(null), [error, setError] = useState('');
  useEffect(() => { void Promise.all([diagnostics.rewardFractions(), diagnostics.taxConfiguration()]).then(([f, t]) => { setFractions(f); setTax(t); }).catch(err => setError(workspaceError(err))); }, []);
  if (error) return <ErrorState title="Workspace unavailable" message={error} />;
  if (!fractions || !tax) return <LoadingState />;
  return <>
    <section className="sm-panel"><div className="sm-toolbar"><strong>Reward fractions</strong><small> {fractions.wallet_unit} · policy: {fractions.current_policy}</small></div>
      {fractions.findings.length ? <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Variant</th><th>Service</th><th>Live</th><th>Credited</th><th>Issue</th></tr></thead>
        <tbody>{fractions.findings.map(row => <tr key={row.variant_id}><td>#{row.variant_id} {row.title}</td><td>{row.service_name}</td><td>{row.live ? 'Yes' : 'No (draft)'}</td><td>{row.credited_coins ?? '—'}</td><td>{row.issues.join(' ')}</td></tr>)}</tbody></table></div>
        : <p className="sm-help">Every reward configuration credits whole coins exactly.</p>}
    </section>
    <section className="sm-panel"><div className="sm-toolbar"><strong>GST configuration</strong><small> {tax.missing_count} of {tax.checked} active variants cannot show GST</small></div>
      {tax.missing.length > 0 && <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Variant</th><th>Service</th><th>Pricing</th><th>Price</th><th>Missing</th></tr></thead>
        <tbody>{tax.missing.map(row => <tr key={row.variant_id}><td>#{row.variant_id} {row.title}</td><td>{row.service_name}{row.published ? '' : ' (draft)'}</td><td>{row.pricing_mode}</td><td>{money(row.price)}</td><td>{row.missing.join('; ')}</td></tr>)}</tbody></table></div>}
      <p className="sm-help">{tax.note}</p>
    </section>
  </>;
}
