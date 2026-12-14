import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import axios from 'axios';
import { Link } from 'react-router-dom';
import { api } from '../../../../common/api/api';
import { inr, workspaceError } from '../shared/workspaceApi';
import { ErrorState, FieldError, FormField } from '../shared/WorkspaceUI';
import { PRICING_MODES, feeLabel, masterApi, pricingModeHelp, previewPricing, type PreviewResult, type PricingMode, type RewardRuleCapability, type ServiceDetail, type Variant } from './masterApi';
import {
  blocksPreview, fieldForMessage, gstTypeLabel, initialPricing, mrpChanged, priceLabel, pricingBody, rewardsChanged, validatePricing,
  type GstType, type PricingErrors, type PricingField, type PricingValues, type RewardType,
} from './pricingForm';

const PREVIEW_DELAY = 500;

/**
 * Simple variant pricing: Service Pricing (MRP, selling price), GST (type and rate), Reward
 * Rules (earn and redeem switches) and one server-calculated Pricing Preview. Additional
 * fees, internal references and tax defaults keep their stored values and are not edited here.
 */
export default function VariantPricingForm({ service, variant, rewardCapability, onSaved, onDirty, onModeChange, onOpenEnquiry }: {
  service: ServiceDetail['service']; variant: Variant; rewardCapability: RewardRuleCapability | null;
  onSaved: (message: string) => void; onDirty: (dirty: boolean) => void; onModeChange: (mode: PricingMode) => void; onOpenEnquiry: () => void;
}) {
  const [initial] = useState(() => initialPricing(variant, service));
  const [values, setValues] = useState<PricingValues>(initial);
  const [pricingMode, setPricingMode] = useState<PricingMode | ''>(variant.pricing_mode || '');
  const [touched, setTouched] = useState<Set<PricingField>>(() => new Set());
  const [submitted, setSubmitted] = useState(false), [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<PricingErrors>({});
  const [previewState, setPreviewState] = useState<{ body: string; result: PreviewResult } | null>(null), [previewing, setPreviewing] = useState(false), [previewError, setPreviewError] = useState('');
  const request = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const mode: PricingMode = pricingMode || service.pricing_mode;
  const enquiryOnly = mode === 'enquiry_only';
  const live = service.publication_status === 'published' && Number(service.status) === 1 && Number(variant.status) === 1;
  const mrpSupported = 'approved_mrp' in variant; // migration 20261205_01 applied
  const canConfigure = Boolean(rewardCapability?.can_configure);
  const context = { mode, serviceGstRate: service.gst_rate, live, mrpSupported, capability: rewardCapability, initial };
  const inputErrors = validatePricing(values, context);

  const set = <K extends keyof PricingValues>(field: K, value: PricingValues[K]) => {
    setValues(current => ({ ...current, [field]: value }));
    setTouched(current => new Set(current).add(field));
    // A new value replaces any earlier message about it (and the general save error).
    setServerErrors(current => { const next = { ...current }; delete next[field]; delete next.form; if (field.startsWith('earn') || field.startsWith('redeem')) delete next.rewards; return next; });
    onDirty(true);
  };

  // Debounced server preview for the current valid inputs; stale requests are aborted.
  const previewBody = enquiryOnly || blocksPreview(inputErrors) ? null
    : JSON.stringify({ ...pricingBody({ ...values, mrp_ack: false, reward_ack: false, confirm_live: false }, { ...context, pricingMode, version: variant.version }), variant_id: variant.id, service_gst_rate: service.gst_rate, service_pricing_mode: service.pricing_mode });
  const preview = previewBody && previewState?.body === previewBody ? previewState.result : null;
  const previewBusy = previewing || Boolean(previewBody && previewState?.body !== previewBody);
  const regularPayable = preview?.steps?.regular_payable ?? null;
  const errors = validatePricing(values, { ...context, regularPayable });
  const id = (name: string) => `pf-${variant.id}-${name}`;
  const errorFor = (field: PricingField) => serverErrors[field] ?? (submitted || touched.has(field) ? errors[field] : undefined);
  const invalid = (field: PricingField) => ({ 'aria-invalid': Boolean(errorFor(field)) || undefined, 'aria-describedby': errorFor(field) ? id(`${field}-error`) : undefined });
  useEffect(() => {
    request.current?.abort();
    setPreviewError('');
    if (!previewBody) { request.current = null; setPreviewing(false); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request.current = controller; setPreviewing(true);
      previewPricing(JSON.parse(previewBody) as Record<string, unknown>, controller.signal)
        .then(result => { if (request.current === controller) setPreviewState({ body: previewBody, result }); })
        .catch(err => { if (request.current === controller && !axios.isCancel(err)) setPreviewError(workspaceError(err)); })
        .finally(() => { if (request.current === controller) { request.current = null; setPreviewing(false); } });
    }, PREVIEW_DELAY);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [previewBody]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length) {
      window.requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true); setServerErrors({});
    try {
      await api.patch(`${masterApi}/variants/${variant.id}/pricing`, pricingBody(values, { ...context, pricingMode, version: variant.version }));
      onSaved(enquiryOnly ? `${variant.variant_code || variant.title} is now set to Enquiry Only. A new pricing version was recorded.` : `Pricing for ${variant.variant_code || variant.title} saved. A new pricing version was recorded.`);
    } catch (err) {
      const message = workspaceError(err);
      setServerErrors({ [fieldForMessage(message)]: message });
    } finally { setSaving(false); }
  };

  const hasFees = variant.govt_fee_type !== 'none' || variant.follow_up_fee_type !== 'none';
  const rewardsOn = values.earn || values.redeem;
  return <section className="sm-panel"><form ref={form} className="sm-form sm-pricing-form" noValidate onSubmit={event => void save(event)}>
    <div className="sm-toolbar"><div><strong>{variant.variant_code || 'No code'} · {variant.title}</strong><small> {Number(variant.status) ? 'Active' : 'Hidden until publish'}</small></div></div>
    {variant.staged.length > 0 && <div className="sm-notice">An imported pricing change is staged for this variant and applies when the service is published.</div>}
    <div className="sm-field sm-mode-field"><label htmlFor={id('mode')}>Pricing mode</label>
    <select id={id('mode')} value={pricingMode} onChange={event => { const next = event.target.value as PricingMode | ''; setPricingMode(next); onModeChange(next || service.pricing_mode); setServerErrors({}); onDirty(true); }}>
      <option value="">Use service default ({PRICING_MODES.find(item => item.value === service.pricing_mode)?.label})</option>
      {PRICING_MODES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </select>
    <small className="sm-help">{pricingModeHelp(mode)}</small></div>

    {enquiryOnly ? <div className="sm-enquiry-summary">
      <p className="sm-price-on-enquiry">Price on Enquiry</p>
      <p className="sm-help">Customers see Enquire Now and submit the enquiry form. Add to cart, checkout and online payment are blocked. Saved prices and reward settings are kept and used again if you switch back.</p>
      <button type="button" className="sm-btn" onClick={onOpenEnquiry}>Open enquiry form</button>
    </div> : <div className="sm-pricing-layout"><div className="sm-pricing-config">
      <Section title="Service Pricing">
        {mrpSupported && <FormField label="MRP (₹)" hint="Optional. The approved comparison price, including GST and fixed fees." id={id('approved_mrp')} error={errorFor('approved_mrp')}>
          <input id={id('approved_mrp')} type="number" min="0" step="0.01" inputMode="decimal" value={values.approved_mrp} onChange={event => set('approved_mrp', event.target.value)} {...invalid('approved_mrp')} />
        </FormField>}
        <FormField label={priceLabel(mode, values.gst_type)} id={id('price')} error={errorFor('price')} required>
          <input id={id('price')} type="number" min="0" step="0.01" inputMode="decimal" value={values.price} onChange={event => set('price', event.target.value)} {...invalid('price')} />
        </FormField>
        {mrpSupported && mrpChanged(values, initial) && values.approved_mrp.trim() !== '' && <div className="sm-span">
          <label className="sm-checkbox"><input type="checkbox" checked={values.mrp_ack} onChange={event => set('mrp_ack', event.target.checked)} {...invalid('mrp_ack')} />This MRP is the approved regular comparison price.</label>
          <FieldError id={id('mrp_ack-error')} message={errorFor('mrp_ack')} />
        </div>}
        {hasFees && <p className="sm-help sm-span">Additional fees on this variant: Government fee {feeLabel(variant.govt_fee_type, variant.govt_fee && inr(variant.govt_fee))} · Follow-up fee {feeLabel(variant.follow_up_fee_type, variant.follow_up_fee && inr(variant.follow_up_fee))}. They stay included in the payable. Change them through <Link to="/service/master-import">Pricing import</Link>.</p>}
      </Section>

      <Section title="GST Configuration">
        {mode === 'legacy' ? <p className="sm-help sm-span">Legacy pricing: the selling price already includes GST and no GST breakdown is stored. Choose Fixed Price as the pricing mode to set GST here.</p> : <>
          <div className="sm-span">
            <span className="sm-field-label" id={id('gst_type-label')}>GST type</span>
            <div className="sm-segmented" role="radiogroup" aria-labelledby={id('gst_type-label')}>
              {(['included', 'extra', 'not_applicable'] as GstType[]).map(type => <label key={type}><input type="radio" name={id('gst_type')} value={type} checked={values.gst_type === type} onChange={() => set('gst_type', type)} />{gstTypeLabel[type]}</label>)}
            </div>
          </div>
          {values.gst_type !== 'not_applicable' ? <FormField label="GST rate (%)" id={id('gst_rate')} error={errorFor('gst_rate')} required={!(Number(service.gst_rate) > 0)}
            hint={Number(service.gst_rate) > 0 ? `Blank uses the service default ${Number(service.gst_rate)}%.` : undefined}>
            <input id={id('gst_rate')} type="number" min="0" max="100" step="0.01" inputMode="decimal" placeholder={Number(service.gst_rate) > 0 ? String(Number(service.gst_rate)) : ''} value={values.gst_rate} onChange={event => set('gst_rate', event.target.value)} {...invalid('gst_rate')} />
          </FormField> : <p className="sm-help sm-span">No GST is charged on this variant (0%). Use this only where finance has confirmed GST does not apply.<FieldError id={id('gst_rate-error')} message={errorFor('gst_rate')} /></p>}
        </>}
      </Section>

      <Section title="Reward Rules">
        {!canConfigure && <p className="sm-notice sm-span">{rewardCapability?.reason || 'Checking reward-rule permissions…'}{rewardCapability && !rewardCapability.policy_approved ? ' Ask an administrator to enable reward-rule configuration once financial-policy approval is recorded.' : ''} Existing rules can still be switched off.</p>}
        <RewardRule label="Earn Rewards" on={values.earn} type={values.earn_type} value={values.earn_value} cap={values.earn_cap} showCap={values.earn_type === 'percentage' || initial.earn_cap !== ''}
          canEnable={canConfigure || initial.earn} editable={canConfigure} id={id('earn')} errors={{ value: errorFor('earn_value'), cap: errorFor('earn_cap') }}
          onToggle={on => set('earn', on)} onType={type => set('earn_type', type)} onValue={value => set('earn_value', value)} onCap={value => set('earn_cap', value)} invalid={invalid} prefix="earn" />
        <RewardRule label="Redeem Rewards" on={values.redeem} type={values.redeem_type} value={values.redeem_value} cap={values.redeem_cap} showCap={values.redeem_type === 'percentage' || initial.redeem_cap !== ''}
          canEnable={canConfigure || initial.redeem} editable={canConfigure} id={id('redeem')} errors={{ value: errorFor('redeem_value'), cap: errorFor('redeem_cap') }}
          onToggle={on => set('redeem', on)} onType={type => set('redeem_type', type)} onValue={value => set('redeem_value', value)} onCap={value => set('redeem_cap', value)} invalid={invalid} prefix="redeem" />
        <FieldError id={id('rewards-error')} message={serverErrors.rewards ?? errors.rewards} />
        {canConfigure && rewardsOn && rewardsChanged(values, initial) && <div className="sm-span">
          <label className="sm-checkbox"><input type="checkbox" checked={values.reward_ack} onChange={event => set('reward_ack', event.target.checked)} {...invalid('reward_ack')} />I am authorised to apply these approved reward rules.</label>
          <FieldError id={id('reward_ack-error')} message={errorFor('reward_ack')} />
        </div>}
        {rewardsOn && rewardCapability && !rewardCapability.operational_rewards_enabled && <p className="sm-help sm-span">Rewards configured. Customer redemption and earning are currently unavailable.</p>}
      </Section>
    </div>

    <aside className="sm-pricing-preview" aria-label="Pricing preview">
      <PricingPreview preview={preview} values={values} mode={mode} busy={previewBusy} error={previewError} blocked={!previewBody} />
    </aside></div>}

    {live && <div>
      <label className="sm-checkbox"><input type="checkbox" checked={values.confirm_live} onChange={event => set('confirm_live', event.target.checked)} {...invalid('confirm_live')} />This variant is live. I confirm customers see the new configuration immediately.</label>
      <FieldError id={id('confirm_live-error')} message={errorFor('confirm_live')} />
    </div>}
    {serverErrors.form && <ErrorState title="Pricing could not be saved" message={serverErrors.form} />}
    <footer className="sm-sticky-actions">
      <button type="button" className="sm-btn" disabled={saving} onClick={() => { setValues(initial); setPricingMode(variant.pricing_mode || ''); onModeChange(variant.pricing.pricing_mode); setTouched(new Set()); setSubmitted(false); setServerErrors({}); onDirty(false); }}>Cancel</button>
      <button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : enquiryOnly ? 'Save enquiry configuration' : 'Save changes'}</button>
    </footer>
  </form></section>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className="sm-pricing-section"><legend>{title}</legend>{children}</fieldset>;
}

function RewardRule({ label, on, type, value, cap, showCap, canEnable, editable, id, errors, onToggle, onType, onValue, onCap, invalid, prefix }: {
  label: string; on: boolean; type: RewardType; value: string; cap: string; showCap: boolean; canEnable: boolean; editable: boolean; id: string;
  errors: { value?: string; cap?: string }; onToggle: (on: boolean) => void; onType: (type: RewardType) => void; onValue: (value: string) => void; onCap: (value: string) => void;
  invalid: (field: PricingField) => Record<string, unknown>; prefix: 'earn' | 'redeem';
}) {
  return <div className="sm-reward-rule sm-span">
    <div className="sm-reward-head">
      <span className="sm-field-label" id={`${id}-label`}>Enable {label}</span>
      <div className="sm-segmented" role="radiogroup" aria-labelledby={`${id}-label`}>
        <label><input type="radio" name={`${id}-on`} checked={on} disabled={!canEnable && !on} onChange={() => onToggle(true)} />Yes</label>
        <label><input type="radio" name={`${id}-on`} checked={!on} onChange={() => onToggle(false)} />No</label>
      </div>
    </div>
    {on && <div className="sm-reward-fields">
      <div className="sm-field"><label htmlFor={`${id}-type`}>{prefix === 'earn' ? 'Earn type' : 'Redeem type'}</label>
        <select id={`${id}-type`} value={type} disabled={!editable} onChange={event => onType(event.target.value as RewardType)}><option value="fixed">Fixed Coins</option><option value="percentage">Percentage</option></select></div>
      <div className="sm-field"><label htmlFor={`${id}-value`}>{prefix === 'earn' ? 'Earn value' : 'Redeem value'} {type === 'fixed' ? '(RP Coins)' : '(%)'}</label>
        <input id={`${id}-value`} type="number" min="0" step={type === 'fixed' ? '1' : '0.01'} inputMode="decimal" value={value} disabled={!editable} onChange={event => onValue(event.target.value)} {...invalid(`${prefix}_value`)} />
        <FieldError id={`${id}_value-error`} message={errors.value} /></div>
      {showCap && <div className="sm-field"><label htmlFor={`${id}-cap`}>Maximum coins <span className="sm-optional">(optional)</span></label>
        <input id={`${id}-cap`} type="number" min="0" step="1" inputMode="numeric" value={cap} disabled={!editable} onChange={event => onCap(event.target.value)} {...invalid(`${prefix}_cap`)} />
        <FieldError id={`${id}_cap-error`} message={errors.cap} /></div>}
    </div>}
  </div>;
}

/** One compact card; every amount comes from the server's pricing engine. */
function PricingPreview({ preview, values, mode, busy, error, blocked }: { preview: PreviewResult | null; values: PricingValues; mode: PricingMode; busy: boolean; error: string; blocked: boolean }) {
  const steps = preview?.steps, regular = preview?.without_redemption;
  const rows: [string, string, string?][] = [];
  if (steps && regular) {
    if (steps.mrp_source === 'approved_mrp' && steps.mrp_shown) rows.push(['MRP', inr(steps.mrp_shown)]);
    rows.push(['Selling price', inr(regular.professional_fee)]);
    rows.push(['GST', mode === 'legacy' ? 'Included' : values.gst_type === 'not_applicable' || !regular.gst_rate || Number(regular.gst_rate) === 0 ? 'Not applicable'
      : `${inr(regular.gst_amount)} (${Number(regular.gst_rate)}% ${steps.gst_inclusive ? 'included' : 'added'})`]);
    if (regular.govt_fee_type === 'fixed' && Number(regular.govt_fee) > 0) rows.push(['Government fee', inr(regular.govt_fee)]);
    if (regular.follow_up_fee_type === 'fixed' && Number(regular.follow_up_fee) > 0) rows.push(['Follow-up fee', inr(regular.follow_up_fee)]);
    rows.push(['Regular payable', inr(steps.regular_payable)]);
    const redeeming = values.redeem && steps.rp_coins > 0;
    if (redeeming) { rows.push(['Redeem', `${steps.rp_coins} coins (−${inr(steps.rp_benefit)})`, 'sm-rp']); rows.push(['RP price', inr(steps.rp_price), 'sm-rp']); }
    if (values.earn) rows.push(['Earn', `${steps.earn_coins} RP Coins`, 'sm-earn']);
    rows.push(['Final payable', inr(redeeming ? steps.rp_price : steps.regular_payable), 'sm-final']);
  }
  const notes = (preview?.warnings || []).filter(warning => !/^Legacy pricing|^GST is added on top/.test(warning));
  return <div className="sm-preview-card" aria-busy={busy}>
    <div className="sm-preview-head"><strong>Pricing Preview</strong>{busy && <small>Updating…</small>}</div>
    {blocked && !preview ? <p className="sm-help">Enter a valid selling price{mode === 'fixed_price' ? ' and GST' : ''} to see the preview.</p>
      : rows.length ? <dl className="sm-preview">{rows.map(([label, value, tone]) => <div key={label} className={`sm-preview-row ${tone || ''}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        : !error && <p className="sm-help">Calculating…</p>}
    {error && <p className="sm-field-error" role="alert">{error}</p>}
    {notes.map(note => <p key={note} className="sm-help">{note}</p>)}
    {rows.length > 0 && <small className="sm-help">{values.redeem ? 'Configured maximum-redemption example, ' : ''}calculated by the server. {blocked ? 'Fix the highlighted fields to refresh it.' : ''}</small>}
  </div>;
}
