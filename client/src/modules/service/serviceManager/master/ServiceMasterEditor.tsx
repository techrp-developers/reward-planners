import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Calculator, RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { inr, workspaceError } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge } from '../shared/WorkspaceUI';
import { PublicationDialog } from './ServiceMasterPage';
import BookingFormTab from './BookingFormTab';
import DocumentsTab from './DocumentsTab';
import { ContentDiagnostics } from './ContentDiagnostics';
import { feeLabel, getMasterService, getRewardRuleCapability, masterApi, masterCategories, modeLabel, previewPricing, type MasterRow, type PreviewResult, type PriceDisplay, type PricingSteps, type Quote, type RewardRuleCapability, type ServiceDetail, type Variant } from './masterApi';

const sections = ['basic', 'pricing', 'information', 'booking', 'documents', 'enquiry', 'visibility', 'content'] as const;
type Section = typeof sections[number];
const sectionLabel: Record<Section, string> = { basic: 'Basic information', pricing: 'Pricing, GST & rewards', information: 'Service information', booking: 'Booking form', documents: 'Documents', enquiry: 'Enquiry form', visibility: 'App visibility', content: 'Content check' };

export default function ServiceMasterEditor() {
  const { serviceId } = useParams();
  const [data, setData] = useState<ServiceDetail | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [section, setSection] = useState<Section>('basic'), [categories, setCategories] = useState<{ id: number; name: string; service_scope: string | null }[]>([]);
  const [publication, setPublication] = useState<'publish' | 'unpublish' | 'archive' | 'discard-staged' | null>(null);
  const [rewardCapability, setRewardCapability] = useState<RewardRuleCapability | null>(null);
  const load = useCallback(async () => { setLoading(true); setError(''); try { setData(await getMasterService(serviceId!)); } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); } }, [serviceId]);
  useEffect(() => { void load(); void masterCategories().then(setCategories).catch(() => {}); }, [load]);
  useEffect(() => { let active = true; void getRewardRuleCapability().then(value => { if (active) setRewardCapability(value); }).catch(err => { if (active) setNotice(workspaceError(err)); }); return () => { active = false; }; }, []);
  if (error) return <div className="sm-workspace"><ErrorState message={error} retry={() => void load()} /></div>;
  if (loading || !data) return <div className="sm-workspace"><LoadingState /></div>;
  const { service } = data;
  const staged = data.variants.reduce((total, variant) => total + variant.staged.length, 0);
  const rowFor = { service_id: service.id, service_name: service.name, publication_status: service.publication_status } as MasterRow;

  return <div className="sm-workspace">
    <PageHeader eyebrow={`Service Master · ${service.service_code || data.variants.map(v => v.variant_code).filter(Boolean).join(', ') || 'No code'}`} title={service.name} description={`${service.category_name || 'Uncategorised'} · ${data.order_count} historical orders · pricing version ${data.variants.map(v => v.pricing_version).join('/')}`}>
      <Link className="sm-btn" to="/service/master"><ArrowLeft size={15} />All services</Link>
      <button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} />Refresh</button>
      {service.publication_status === 'published' && <button className="sm-btn" onClick={() => setPublication('unpublish')}>Unpublish</button>}
      {staged > 0 && <button className="sm-btn" onClick={() => setPublication('discard-staged')}>Discard staged</button>}
      {(service.publication_status !== 'published' || staged > 0) && <button className="sm-btn sm-primary" onClick={() => setPublication('publish')}>{staged > 0 && service.publication_status === 'published' ? `Apply ${staged} staged & publish` : 'Publish service'}</button>}
    </PageHeader>
    <div className="sm-notice"><StatusBadge status={service.publication_status} /> {service.needs_classification && <strong> This existing service is not yet classified In-House. Classify it in Classification Review before publishing.</strong>} {staged > 0 && ` ${staged} imported pricing change(s) are staged; customers still see the current price until you publish.`}</div>
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    <nav className="sm-tabs" aria-label="Service sections">{sections.map(item => <button key={item} className={section === item ? 'sm-tab-active' : ''} onClick={() => setSection(item)}>{sectionLabel[item]}</button>)}</nav>
    {section === 'basic' && <BasicForm data={data} categories={categories} onSaved={message => { setNotice(message); void load(); }} />}
    {section === 'pricing' && data.variants.map(variant => <VariantPricing key={variant.id} service={data.service} variant={variant} rewardCapability={rewardCapability} onSaved={message => { setNotice(message); void load(); }} />)}
    {section === 'information' && <InformationView data={data} />}
    {section === 'booking' && <BookingFormTab serviceId={service.id} />}
    {section === 'documents' && <DocumentsTab serviceId={service.id} />}
    {section === 'content' && <ContentDiagnostics serviceId={service.id} />}
    {section === 'enquiry' && <section className="sm-panel"><div className="sm-notice">Enquiry-only services show Enquire Now instead of Add to Cart. Customer name, mobile, email and city are always collected; the fields below are additional.</div><div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Label</th><th>Field name</th><th>Type</th><th>Required</th></tr></thead><tbody>{data.enquiry_fields.map(field => <tr key={field.id}><td>{field.label}</td><td>{field.field_name}</td><td>{field.field_type}</td><td>{Number(field.is_required) ? 'Yes' : 'No'}</td></tr>)}</tbody></table>{!data.enquiry_fields.length && <EmptyState title="No additional enquiry fields" />}</div></section>}
    {section === 'visibility' && <VisibilityForm data={data} onSaved={message => { setNotice(message); void load(); }} />}
    {publication && <PublicationDialog action={{ row: rowFor, action: publication }} onClose={() => setPublication(null)} onDone={message => { setPublication(null); setNotice(message); void load(); }} />}
  </div>;
}

async function patchService(id: number, version: string, body: Record<string, unknown>) { await api.patch(`${masterApi}/services/${id}`, { ...body, version }); }

function BasicForm({ data, categories, onSaved }: { data: ServiceDetail; categories: { id: number; name: string; service_scope: string | null }[]; onSaved: (message: string) => void }) {
  const { service } = data; const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const body: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget));
    if (body.pricing_mode === service.pricing_mode) delete body.pricing_mode; else body.confirm_live_change = body.confirm_live_change === 'on';
    try { await patchService(service.id, service.version, body); onSaved('Service details saved. History recorded.'); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" onSubmit={event => void submit(event)}>
    <fieldset><legend>Identity</legend>
      <label>Display name<input name="name" required maxLength={255} defaultValue={service.name} /></label>
      <label>Service code (single-variant services; grouped services keep codes on variants)<input name="service_code" maxLength={20} pattern="[A-Za-z]{2}[0-9]{3,5}" defaultValue={service.service_code || ''} /></label>
      <label>Category<select name="category_id" defaultValue={service.category_id}>{categories.filter(c => c.service_scope === 'in_house' || c.id === service.category_id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Sub-category<input name="sub_category" maxLength={150} defaultValue={service.sub_category || ''} /></label>
      <label>Description<textarea name="description" rows={4} maxLength={20000} defaultValue={service.description || ''} /></label>
    </fieldset>
    <fieldset><legend>Provider & delivery</legend>
      <label>Provider type<input name="provider_type" maxLength={150} defaultValue={service.provider_type || ''} /></label>
      <label>Provider name<input name="provider_name" maxLength={150} defaultValue={service.provider_name || ''} /></label>
      <label>Customer segment<select name="customer_segment" defaultValue={service.customer_segment || ''}><option value="">Not set</option><option value="individual">Individual</option><option value="business">Business</option><option value="both">Both</option></select></label>
      <label>Fee basis<input name="fee_basis" maxLength={100} defaultValue={service.fee_basis || ''} /></label>
      <label>Indicative TAT (shown to customers)<input name="tat_text" maxLength={255} defaultValue={service.tat_text || ''} /></label>
      <label>Estimated processing days (used for delay alerts; blank if not fixed)<input name="estimated_days" type="number" min="0" max="3650" defaultValue={service.estimated_days ?? ''} /></label>
    </fieldset>
    <fieldset><legend>Tax defaults</legend>
      <label>HSN/SAC<input name="hsn_sac" pattern="[0-9]{4,8}" maxLength={8} defaultValue={service.hsn_sac || ''} /></label>
      <label>Default GST rate (%)<input name="gst_rate" type="number" min="0" max="100" step="0.01" defaultValue={service.gst_rate || ''} /></label>
      <label>Service pricing type (variants may override)<select name="pricing_mode" defaultValue={service.pricing_mode}><option value="legacy">Legacy (price includes GST)</option><option value="fixed_price">Fixed fee + GST</option><option value="enquiry_only">Enquiry only</option></select></label>
      {service.publication_status === 'published' && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />This service is live. I confirm a pricing-type change applies to customers immediately.</label>}
    </fieldset>
    <label>Change reason<textarea name="reason" required maxLength={500} rows={2} /></label>
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save details'}</button></footer>
  </form></section>;
}

function VariantPricing({ service, variant, rewardCapability, onSaved }: { service: ServiceDetail['service']; variant: Variant; rewardCapability: RewardRuleCapability | null; onSaved: (message: string) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [preview, setPreview] = useState<PreviewResult | null>(null), [previewing, setPreviewing] = useState(false);
  const live = service.publication_status === 'published' && Number(service.status) === 1 && Number(variant.status) === 1;
  const mrpSupported = 'approved_mrp' in variant; // migration 20261205_01 applied
  const initialRewardMode = Number(variant.can_earn_reward) ? Number(variant.can_redeem_reward) ? 'both' : 'earn' : Number(variant.can_redeem_reward) ? 'redeem' : 'none';
  const [rewardMode, setRewardMode] = useState(initialRewardMode);
  const body = (form: HTMLFormElement) => {
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    return {
      pricing_mode: values.pricing_mode || null, price: values.price, original_price: values.price, gst_rate: values.gst_rate,
      govt_fee_type: values.govt_fee_type, govt_fee: values.govt_fee_type === 'fixed' ? values.govt_fee : null, govt_fee_gst_applicable: values.govt_fee_gst_applicable === 'on' ? 1 : 0,
      follow_up_fee_type: values.follow_up_fee_type, follow_up_fee: values.follow_up_fee_type === 'fixed' ? values.follow_up_fee : null,
      rewards: {
        mode: rewardMode, earn_reward_type: values.earn_reward_type || variant.earn_reward_type || 'fixed',
        earn_reward_value: values.earn_reward_value || variant.earn_reward_value || '0', max_earn_reward: values.max_earn_reward ?? variant.max_earn_reward ?? '',
        redemption_type: values.redemption_type || variant.redemption_type || 'fixed', redemption_value: values.redemption_value || variant.redemption_value || '0',
        max_redemption_amount: values.max_redemption_amount ?? variant.max_redemption_amount ?? '',
      },
      mps_listed_price_reference: values.mps_listed_price_reference, mps_professional_fee_reference: values.mps_professional_fee_reference,
      reason: values.reason, version: variant.version, confirm_live_change: values.confirm_live_change === 'on', reward_policy_acknowledged: values.reward_ack === 'on',
      wallet_balance: values.wallet_balance, offer_price: values.offer_price || undefined, service_gst_rate: service.gst_rate, service_pricing_mode: service.pricing_mode,
      ...(mrpSupported ? { approved_mrp: values.approved_mrp ?? '', price_includes_gst: values.price_includes_gst === '1' ? 1 : 0, mrp_approval_confirmed: values.mrp_ack === 'on' } : {}),
    };
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    try { await api.patch(`${masterApi}/variants/${variant.id}/pricing`, body(event.currentTarget)); onSaved(`Pricing for ${variant.variant_code || variant.title} saved. A new pricing version was recorded.`); }
    catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  const quote = async (form: HTMLFormElement) => { setPreviewing(true); setError(''); try { setPreview(await previewPricing({ ...body(form), variant_id: variant.id })); } catch (err) { setError(workspaceError(err)); } finally { setPreviewing(false); } };
  return <section className="sm-panel"><form className="sm-form" onSubmit={event => void save(event)} onChange={() => setPreview(null)}>
    <div className="sm-toolbar"><div><strong>{variant.variant_code || 'No code'} · {variant.title}</strong><small> {modeLabel[variant.pricing?.pricing_mode || 'legacy']} · {Number(variant.status) ? 'Active' : 'Hidden until publish'}</small></div>{variant.pricing?.error && <span className="sm-error-text">{variant.pricing.error}</span>}</div>
    {variant.staged.length > 0 && <div className="sm-notice">Staged from import (applies on publish): {Object.entries(variant.staged[variant.staged.length - 1].payload.variant || {}).filter(([key]) => ['pricing_mode', 'price', 'gst_rate', 'govt_fee_type', 'govt_fee', 'follow_up_fee_type', 'follow_up_fee', 'redemption_value', 'earn_reward_value'].includes(key)).map(([key, value]) => `${key}: ${value ?? '—'}`).join(' · ') || 'activate variant'}</div>}
    <fieldset><legend>Pricing and GST</legend>
      <label>Pricing type<select name="pricing_mode" defaultValue={variant.pricing_mode || ''}><option value="">Inherit service ({modeLabel[service.pricing_mode]})</option><option value="fixed_price">Fixed fee + GST</option><option value="enquiry_only">Enquiry only</option><option value="legacy">Legacy (price includes GST)</option></select></label>
      <label>Professional fee / MRP excluding GST (INR) — for legacy, the GST-inclusive price<input name="price" type="number" min="0" step="0.01" required defaultValue={variant.price} /></label>
      <label>GST rate override (%) — blank uses the service default<input name="gst_rate" type="number" min="0" max="100" step="0.01" defaultValue={variant.gst_rate || ''} /></label>
      {mrpSupported && <label>GST basis (fixed price only)<select name="price_includes_gst" defaultValue={String(Number(variant.price_includes_gst || 0))}><option value="0">Exclusive — GST is added to the fee</option><option value="1">Inclusive — the fee already contains GST</option></select></label>}
      <label>Government / statutory fee<select name="govt_fee_type" defaultValue={variant.govt_fee_type}><option value="none">None (confirmed nil)</option><option value="fixed">Fixed amount</option><option value="at_actual">At actual (not charged at checkout)</option><option value="enquiry">On enquiry</option></select></label>
      <label>Government fee amount (INR, when fixed)<input name="govt_fee" type="number" min="0" step="0.01" defaultValue={variant.govt_fee || ''} /></label>
      <label className="sm-checkbox"><input type="checkbox" name="govt_fee_gst_applicable" defaultChecked={Number(variant.govt_fee_gst_applicable) === 1} />GST applies to the government fee (only if confirmed by finance)</label>
      <label>Follow-up fee<select name="follow_up_fee_type" defaultValue={variant.follow_up_fee_type}><option value="none">None</option><option value="fixed">Fixed amount (GST-inclusive)</option><option value="at_actual">At actual</option><option value="enquiry">On enquiry</option></select></label>
      <label>Follow-up fee amount incl. GST (INR, when fixed)<input name="follow_up_fee" type="number" min="0" step="0.01" defaultValue={variant.follow_up_fee || ''} /></label>
    </fieldset>
    {mrpSupported && <fieldset><legend>Approved MRP (customer comparison price)</legend>
      <label>Approved MRP incl. GST and fixed fees (INR, blank = none)<input name="approved_mrp" type="number" min="0" step="0.01" defaultValue={variant.approved_mrp || ''} /></label>
      <p className="sm-help">Shown to customers as the MRP. It must be on the same basis as the payable (GST and fixed fees included) and cannot be lower than the regular payable. A strike-through appears only when it is higher than the service price. Reward-point redemption is shown separately as the RP price and is never treated as a discount.
        {variant.mrp_approved_at ? ` Approved ${new Date(variant.mrp_approved_at).toLocaleString('en-IN')}.` : ' No MRP approved yet.'}
        {variant.original_price && !variant.approved_mrp ? ` Historical original price ${inr(variant.original_price)} is not used.` : ''}</p>
      <label className="sm-checkbox"><input type="checkbox" name="mrp_ack" />I confirm this MRP is the approved regular comparison price for this variant (required when setting or changing it).</label>
    </fieldset>}
    <fieldset><legend>Rewards</legend>
      <label>Reward mode<select name="reward_mode" value={rewardMode} onChange={event => setRewardMode(event.target.value)}><option value="none">No rewards</option><option value="earn" disabled={!rewardCapability?.can_configure && rewardMode !== 'earn'}>Earn only</option><option value="redeem" disabled={!rewardCapability?.can_configure && rewardMode !== 'redeem'}>Redeem only</option><option value="both" disabled={!rewardCapability?.can_configure && rewardMode !== 'both'}>Earn and redeem</option></select></label>
      {!rewardCapability?.can_configure && <div className="sm-notice">{rewardCapability?.reason || 'Checking reward-rule policy and wallet schema compatibility.'} Existing rules can be disabled; activation and rule changes stay blocked.</div>}
      {(rewardMode === 'earn' || rewardMode === 'both') && <fieldset disabled={!rewardCapability?.can_configure}>
        <legend>Earning configuration</legend>
        <label>Earning type<select name="earn_reward_type" defaultValue={variant.earn_reward_type}><option value="fixed">Fixed coins</option><option value="percentage">Percentage of fee basis</option></select></label>
        <label>Reward gain value (whole coins for fixed)<input name="earn_reward_value" type="number" min="0" step="0.01" defaultValue={variant.earn_reward_value} /></label>
        <label>Earning cap (coins, blank = none)<input name="max_earn_reward" type="number" min="0" step="1" defaultValue={variant.max_earn_reward || ''} /></label>
      </fieldset>}
      {(rewardMode === 'redeem' || rewardMode === 'both') && <fieldset disabled={!rewardCapability?.can_configure}>
        <legend>Redemption configuration</legend>
        <label>Maximum redemption type<select name="redemption_type" defaultValue={variant.redemption_type}><option value="fixed">Fixed coins (1 coin = ₹1)</option><option value="percentage">Percentage of fee basis</option></select></label>
        <label>Maximum redemption value<input name="redemption_value" type="number" min="0" step="0.01" defaultValue={variant.redemption_value} /></label>
        <label>Redemption cap (coins, blank = none)<input name="max_redemption_amount" type="number" min="0" step="1" defaultValue={variant.max_redemption_amount || ''} /></label>
      </fieldset>}
      {rewardCapability?.can_configure && rewardMode !== 'none' && <label className="sm-checkbox"><input type="checkbox" name="reward_ack" />I am authorised to apply the approved reward rules.</label>}
    </fieldset>
    <fieldset><legend>Internal references (not shown to customers)</legend>
      <label>MPS listed price reference<input name="mps_listed_price_reference" type="number" min="0" step="0.01" defaultValue={variant.mps_listed_price_reference || ''} /></label>
      <label>MPS professional fee reference<input name="mps_professional_fee_reference" type="number" min="0" step="0.01" defaultValue={variant.mps_professional_fee_reference || ''} /></label>
      <p className="sm-help">MPS govt fee reference: {variant.mps_govt_fee_reference || '—'} · Sheet payable: {variant.sheet_payable_reference ? inr(variant.sheet_payable_reference) : '—'} · Input status: {variant.pricing_input_status || '—'}</p>
    </fieldset>
    <fieldset><legend>Live pricing preview (server)</legend>
      <label>Example wallet balance (blank = enough for maximum redemption)<input name="wallet_balance" type="number" min="0" step="1" /></label>
      <label>Example offer fee excl. GST (optional)<input name="offer_price" type="number" min="0" step="0.01" /></label>
      <button type="button" className="sm-btn" disabled={previewing} onClick={event => { const form = event.currentTarget.form; if (form) void quote(form); }}><Calculator size={15} />{previewing ? 'Calculating…' : 'Calculate preview'}</button>
      {preview && (preview.message ? <p className="sm-help">{preview.message}</p> : <>
        {preview.steps && <PricingStepsView steps={preview.steps} />}
        {preview.customer_display && preview.configured_display && <DisplayCompare now={preview.customer_display} configured={preview.configured_display} />}
        {(preview.warnings || []).map(warning => <div key={warning} className="sm-notice" role="status">{warning}</div>)}
        <div className="sm-preview-grid"><QuoteList title="Without redemption" quote={preview.without_redemption!} /><QuoteList title={`With redemption (${preview.applied_coins} coins)`} quote={preview.with_redemption!} /><p className="sm-help">{preview.note}</p></div>
      </>)}
    </fieldset>
    {live && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />This variant is live. I confirm customers will pay the new price immediately.</label>}
    <label>Change reason<textarea name="reason" required maxLength={500} rows={2} /></label>
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save pricing'}</button></footer>
  </form></section>;
}

/** Regular payable -> RP redemption benefit -> GST and fees -> RP price -> earn coins. */
function PricingStepsView({ steps }: { steps: PricingSteps }) {
  const fee = (type: PricingSteps['govt_fee_type'], amount: string | null) => (type === 'fixed' && amount ? inr(amount) : feeLabel(type, amount));
  const rows: [string, string][] = [
    ['MRP shown', steps.mrp_shown ? `${inr(steps.mrp_shown)} (${steps.mrp_source === 'approved_mrp' ? 'approved MRP' : 'regular price, no MRP approved'})` : '—'],
    ['Regular payable', inr(steps.regular_payable)],
    ...(steps.offer_payable ? [['Offer price (promotion)', inr(steps.offer_payable)] as [string, string]] : []),
    ['RP redemption', `${steps.rp_coins} coins × ₹${steps.coin_value} → benefit ${inr(steps.rp_benefit)}`],
    ['GST', steps.gst_rate ? `${steps.gst_amount ? inr(steps.gst_amount) : '—'} @ ${Number(steps.gst_rate)}% (${steps.gst_inclusive ? 'included in the fee' : 'added to the fee'}) · taxable ${steps.taxable_amount ? inr(steps.taxable_amount) : '—'}` : 'Not configured (legacy price includes GST)'],
    ['Government fee', fee(steps.govt_fee_type, steps.govt_fee)], ['Follow-up fee', fee(steps.follow_up_fee_type, steps.follow_up_fee)],
    ['RP price', inr(steps.rp_price)],
    ['Earn on completion', `${steps.earn_coins} coins${steps.reward_fraction_pending ? ' (fraction not credited)' : ''}`],
  ];
  return <dl className="sm-preview"><dt><strong>Effective RP price</strong></dt><dd />{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>;
}

function DisplayCompare({ now, configured }: { now: PriceDisplay; configured: PriceDisplay }) {
  const line = (d: PriceDisplay) => `MRP ${d.mrp ? inr(d.mrp) : '—'}${d.has_strike_through ? ` (struck, ${d.discount_percent}% ${d.discount_source === 'offer' ? 'offer' : 'below MRP'})` : ''} · Service price ${d.service_price ? inr(d.service_price) : '—'} · ${d.rp_available && d.rp_price ? `RP price ${inr(d.rp_price)} with ${d.rp_redeem_coins} coins` : `RP price hidden (${d.rp_unavailable_reason || 'not available'})`} · ${d.earn_available ? `earn ${d.earn_coins}` : 'no earning shown'}`;
  return <dl className="sm-preview"><dt><strong>Customers see now</strong></dt><dd>{line(now)}</dd><dt><strong>After wallet activation</strong></dt><dd>{line(configured)}</dd></dl>;
}

function QuoteList({ title, quote }: { title: string; quote: Quote }) {
  const rows: [string, string | null | undefined][] = [
    ['Professional fee', inr(quote.professional_fee)], ['Promotional discount', inr(quote.promo_discount)], ['Reward redemption', inr(quote.applied_reward_redemption)],
    ['Net professional fee (taxable)', quote.taxable_amount ? inr(quote.taxable_amount) : 'GST included'], ['GST', quote.gst_amount ? `${inr(quote.gst_amount)} @ ${Number(quote.gst_rate)}%` : '—'],
    ['Government fee', feeLabel(quote.govt_fee_type, quote.govt_fee && inr(quote.govt_fee))], ['Follow-up fee', feeLabel(quote.follow_up_fee_type, quote.follow_up_fee && inr(quote.follow_up_fee))],
    ['Final payable', inr(quote.final_payable_amount)], ['Reward gain', `${inr(quote.reward_gain)}${quote.reward_fraction_pending ? ' (fractional — blocked)' : ''}`],
  ];
  return <dl className="sm-preview"><dt><strong>{title}</strong></dt><dd />{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}{quote.additional_fee_notice && <><dt>Additional fees</dt><dd>{quote.additional_fee_notice}</dd></>}</dl>;
}

function InformationView({ data }: { data: ServiceDetail }) {
  const faq = data.sections.find(section => section.section_type === 'faq');
  const text = (content: unknown) => Array.isArray(content) ? content.map(item => Array.isArray(item) ? item.filter(Boolean).join(' — ') : typeof item === 'object' && item ? `${(item as { question?: string }).question} ${(item as { answer?: string }).answer}` : String(item)) : [String(content ?? '')];
  return <section className="sm-panel"><div className="sm-notice">Imported from the Service Master. Edit customer-facing section content through the existing variant section tools; this view shows what customers see.</div>
    {data.variants.map(variant => <details key={variant.id} open><summary><strong>{variant.variant_code} · {variant.title}</strong></summary>{variant.sections.map(section => <div key={section.id}><h4>{section.title || section.section_type}</h4><ul>{text(section.content).map((line, i) => <li key={i}>{line}</li>)}</ul></div>)}{!variant.sections.length && <p className="sm-help">No sections for this variant.</p>}</details>)}
    {faq && <><h4>FAQ</h4><ul>{text(faq.content).map((line, i) => <li key={i}>{line}</li>)}</ul></>}
  </section>;
}

function VisibilityForm({ data, onSaved }: { data: ServiceDetail; onSaved: (message: string) => void }) {
  const { service } = data; const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    const body = { reason: form.get('reason'), sort_order: form.get('sort_order'), is_featured: form.get('is_featured') === 'on' ? 1 : 0, is_popular: form.get('is_popular') === 'on' ? 1 : 0, is_recommended: form.get('is_recommended') === 'on' ? 1 : 0, show_enquiry: form.get('show_enquiry') === 'on' ? 1 : 0 };
    try { await patchService(service.id, service.version, body); onSaved('Visibility saved.'); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" onSubmit={event => void submit(event)}>
    <p className="sm-help">Publication: <StatusBadge status={service.publication_status} />. Use Publish / Unpublish above to change what customers see. Home-section placement is managed in the existing home sections tools.</p>
    <label>Display priority (lower shows first)<input name="sort_order" type="number" min="0" max="1000000" defaultValue={service.sort_order} /></label>
    <label className="sm-checkbox"><input type="checkbox" name="is_featured" defaultChecked={Number(service.is_featured) === 1} />Featured</label>
    <label className="sm-checkbox"><input type="checkbox" name="is_popular" defaultChecked={Number(service.is_popular) === 1} />Popular</label>
    <label className="sm-checkbox"><input type="checkbox" name="is_recommended" defaultChecked={Number(service.is_recommended) === 1} />Recommended</label>
    <label className="sm-checkbox"><input type="checkbox" name="show_enquiry" defaultChecked={Number(service.show_enquiry) === 1} />Show Enquire Now</label>
    <label>Change reason<textarea name="reason" required maxLength={500} rows={2} /></label>
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save visibility'}</button></footer>
  </form></section>;
}
