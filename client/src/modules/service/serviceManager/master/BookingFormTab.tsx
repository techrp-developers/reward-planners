import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { dateLabel, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, EmptyState, ErrorState, FormField, LoadingState, StatusBadge, errorProps } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import {
  bookingFormAction, getBookingForm, bookingFormVersions, restoreBookingForm, saveBookingFormDraft,
  type BookingDefinition, type BookingField, type BookingFormConfig, type BookingInputType, type BookingRule,
} from './masterApi';
import { CHOICE_TYPES, INPUT_TYPE_LABELS, fieldIndexOf, hasErrors, keyFromLabel, validateBookingFields, type FieldErrors } from './formFieldRules';

const blankField = (index: number): BookingField => ({ key: '', label: '', input_type: 'text', placeholder: null, help_text: null, options: null, is_required: false, visible_when: null, required_when: null, validation: {}, prefill: null, variant_ids: null, sort_order: index, is_active: true });
const optionsText = (field: BookingField) => (field.options || []).map(option => option.value === option.label ? option.value : `${option.value}|${option.label}`).join('\n');
const parseOptions = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean).map(line => { const [value, label] = line.split('|'); return { value: value.trim(), label: (label ?? value).trim() }; });

/**
 * Booking Form Configuration — the details collected after Book Now / Continue Booking for
 * paid services. Enquiry-only services keep using the enquiry form. Changes are saved as a
 * draft and reach customers only when published; orders keep the version they were booked with.
 */
export default function BookingFormTab({ serviceId, onDirty }: { serviceId: number; onDirty?: (dirty: boolean) => void }) {
  const query = useServiceRead('booking', 'config', signal => getBookingForm(serviceId, signal), { serviceId });
  const [config, setConfig] = useState<BookingFormConfig | null>(null);
  const [working, setWorking] = useState<BookingDefinition | null>(null), [dirty, setDirty] = useState(false), [submitted, setSubmitted] = useState(false);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] }), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [reason] = useState('Booking form updated from Service dashboard'), [versions, setVersions] = useState<Awaited<ReturnType<typeof bookingFormVersions>> | null>(null);

  // Adopt refreshed server data only while nothing is being edited; a dirty form is never replaced.
  const latest = query.data;
  const apply = (data: BookingFormConfig) => {
    setConfig(data); setWorking(structuredClone((data.draft || data.published)?.definition || { fields: [], settings: { address_requirement: 'billing', allow_someone_else: true } })); setDirty(false); setSubmitted(false); setMessages({ errors: [], warnings: [] });
  };
  if (latest && latest !== config && !dirty) apply(latest);
  const changedElsewhere = dirty && Boolean(latest && config) && (latest!.draft?.token !== config!.draft?.token || latest!.published?.version_no !== config!.published?.version_no);
  const load = async () => { await query.refetch({ cancelRefetch: false }); };
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);

  if (!config && query.error) return <section className="sm-panel"><ErrorState message={workspaceError(query.error)} retry={() => void load()} /></section>;
  if (!config || !working) return <section className="sm-panel"><LoadingState /></section>;

  const variantName = (id: number) => { const v = config.variants.find(item => Number(item.id) === Number(id)); return v ? v.variant_code || v.title : `#${id}`; };
  const update = (next: BookingDefinition) => { setWorking(next); setDirty(true); setNotice(''); setMessages(current => ({ ...current, errors: [] })); };
  const setField = (index: number, patch: Partial<BookingField>) => update({ ...working, fields: working.fields.map((field, i) => i === index ? { ...field, ...patch } : field) });
  const move = (index: number, delta: number) => { const fields = [...working.fields]; const [item] = fields.splice(index, 1); fields.splice(index + delta, 0, item); update({ ...working, fields: fields.map((field, i) => ({ ...field, sort_order: i })) }); };
  const fail = (err: unknown) => {
    const data = (err as { response?: { data?: { errors?: string[]; warnings?: string[] } } }).response?.data;
    setMessages({ errors: data?.errors?.length ? data.errors : [workspaceError(err)], warnings: data?.warnings || [] });
  };
  const run = async (work: () => Promise<string>) => { setBusy(true); setMessages({ errors: [], warnings: [] }); try { const message = await work(); setNotice(message); } catch (err) { fail(err); } finally { setBusy(false); } };

  const localErrors = validateBookingFields(working.fields);
  const validate = () => {
    setSubmitted(true);
    if (!hasErrors(localErrors)) return true;
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return false;
  };
  const saveDraft = () => { if (!validate()) return; return run(async () => {
    const result = await saveBookingFormDraft(serviceId, { definition: working, token: config.draft?.token });
    setMessages({ errors: [], warnings: result.warnings }); setDirty(false); await load(); return 'Draft saved. Customers still see the published form until you publish.';
  }); };
  const publish = () => { if (!validate()) return; return run(async () => {
    if (dirty) await saveBookingFormDraft(serviceId, { definition: working, token: config.draft?.token });
    const fresh = await getBookingForm(serviceId);
    const result = await bookingFormAction(serviceId, 'publish', { reason, token: fresh.draft?.token });
    setDirty(false); await load(); return `Version ${result.version_no} published. New bookings use it; existing orders keep the version they were booked with.`;
  }); };
  const discard = () => run(async () => { await bookingFormAction(serviceId, 'discard', { reason: reason || 'Draft discarded' }); await load(); return 'Draft discarded.'; });

  return <>
    {changedElsewhere && <ConflictNotice message="This booking form has been updated elsewhere. Review the latest version before saving."
      onReview={() => { if (window.confirm('Discard your unsaved booking form changes and load the latest version?')) apply(latest!); }} />}
    <section className="sm-panel">
      <div className="sm-notice">
        {config.enquiry_only ? <strong>This service is enquiry-only, so customers use the Enquiry form and this booking form is not shown. You can still prepare it for when the service becomes bookable. </strong> : null}
        Customers fill this form after Book Now or Continue Booking and before Review &amp; Pay. Applicant details (Myself or Someone else: name, mobile and relationship) are always collected, so do not add them here. Never ask for passwords, OTPs, PINs or card details; collect identity numbers only when the service cannot be delivered without them, and prefer a document upload.
      </div>
      <div className="sm-toolbar">
        <div>
          <strong>Booking form</strong>{' '}
          {config.published ? <small>Published version {config.published.version_no} · {dateLabel(config.published.published_at || undefined)}</small> : <small>Not published: customers are asked only for applicant details.</small>}
          {config.draft && <> · <StatusBadge status="draft" /></>} {dirty && <small> · unsaved changes</small>}
        </div>
        <div>
          <button className="sm-btn" disabled={busy} onClick={() => void bookingFormVersions(serviceId).then(setVersions).catch(fail)}>Version history</button>
          <button className="sm-btn" disabled={busy || !dirty} onClick={() => void saveDraft()}>Save draft</button>
        </div>
      </div>
      {notice && <p role="status" className="sm-notice">{notice}</p>}
      {messages.errors.some(message => fieldIndexOf(message) === null) && <div role="alert" className="sm-error-text"><strong>Fix before saving:</strong><ul>{messages.errors.filter(message => fieldIndexOf(message) === null).map(item => <li key={item}>{item}</li>)}</ul></div>}
      {messages.warnings.length > 0 && <div className="sm-notice"><strong>Review:</strong><ul>{messages.warnings.map(item => <li key={item}>{item}</li>)}</ul></div>}

      <fieldset className="sm-form"><legend>Booking settings</legend>
        <label>Address needed at Review &amp; Pay<select value={working.settings.address_requirement} onChange={event => update({ ...working, settings: { ...working.settings, address_requirement: event.target.value as 'billing' | 'service_location' } })}>
          <option value="billing">Billing address only (most services)</option><option value="service_location">Service location (visit, inspection or delivery at an address)</option>
        </select></label>
        <label className="sm-checkbox"><input type="checkbox" checked={working.settings.allow_someone_else} onChange={event => update({ ...working, settings: { ...working.settings, allow_someone_else: event.target.checked } })} />Allow booking for someone else (the signed-in customer remains the order owner)</label>
      </fieldset>

      {working.fields.map((field, index) => <FieldEditor key={index} index={index} field={field} config={config} allKeys={working.fields.map(item => item.key).filter(Boolean)}
        errors={submitted ? localErrors[index] : {}} serverErrors={messages.errors.filter(message => fieldIndexOf(message) === index)}
        keyLocked={Boolean(field.key && config.published?.definition.fields.some(publishedField => publishedField.key === field.key))}
        onChange={patch => setField(index, patch)} onMove={delta => move(index, delta)} last={index === working.fields.length - 1}
        onRemove={() => update({ ...working, fields: working.fields.filter((_, i) => i !== index) })} variantName={variantName} />)}
      {!working.fields.length && <EmptyState title="No additional booking fields" description="Only applicant details are collected. Add fields for the service-specific information your team needs." />}
      <button className="sm-btn" disabled={working.fields.length >= 40} onClick={() => update({ ...working, fields: [...working.fields, blankField(working.fields.length)] })}><Plus size={15} />Add field</button>

      <div className="sm-form">
        <footer>
          {config.draft && <button className="sm-btn" disabled={busy} onClick={() => void discard()}><Trash2 size={15} />Discard draft</button>}
          <button className="sm-btn sm-primary" disabled={busy || (!config.draft && !dirty)} onClick={() => void publish()}>{busy ? 'Working…' : 'Publish booking form'}</button>
        </footer>
        <p className="sm-help">{config.orders_with_snapshot} order(s) have booking details frozen at the time of booking; publishing does not change them.</p>
      </div>
    </section>

    {versions && <section className="sm-panel"><div className="sm-toolbar"><strong>Version history</strong><button className="sm-btn" onClick={() => setVersions(null)}>Close</button></div>
      <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Version</th><th>State</th><th>Published</th><th>By</th><th>Reason</th><th /></tr></thead><tbody>
        {versions.map(row => <tr key={row.id}><td>{row.version_no}</td><td><StatusBadge status={row.state} /></td><td>{dateLabel(row.published_at || undefined)}</td><td>{row.published_by_name || '—'}</td><td>{row.note || '—'}</td>
          <td><button className="sm-btn" disabled={busy} onClick={() => void run(async () => { await restoreBookingForm(serviceId, row.id, reason); setVersions(null); setDirty(false); await load(); return `Version ${row.version_no} copied into a new draft. Review and publish it to apply.`; })}><RotateCcw size={14} />Restore as draft</button></td></tr>)}
      </tbody></table>{!versions.length && <EmptyState title="No published versions yet" />}</div></section>}

    <section className="sm-panel"><div className="sm-notice">Post-payment documents and their conditions are configured in the <strong>Documents</strong> tab (draft, preview, approval, publish). Conditions there use the published booking form answers.</div></section>
  </>;
}

function FieldEditor({ field, index, config, allKeys, errors, serverErrors, keyLocked, onChange, onMove, onRemove, last, variantName }: {
  field: BookingField; index: number; config: BookingFormConfig; allKeys: string[]; last: boolean; errors: FieldErrors; serverErrors: string[]; keyLocked: boolean;
  onChange: (patch: Partial<BookingField>) => void; onMove: (delta: number) => void; onRemove: () => void; variantName: (id: number) => string;
}) {
  const others = allKeys.filter(key => key !== field.key);
  const v = field.validation || {};
  const id = (name: string) => `bf-${index}-${name}`;
  const labelServerError = serverErrors.find(message => /label|question/i.test(message));
  const keyServerError = serverErrors.find(message => /key|field name/i.test(message));
  const optionsServerError = serverErrors.find(message => /option|choice/i.test(message));
  const otherServerErrors = serverErrors.filter(message => ![labelServerError, keyServerError, optionsServerError].includes(message));
  const [optionText, setOptionText] = useState(() => optionsText(field));
  const setValidation = (name: string, value: string) => { const next: Record<string, string | number> = { ...v }; if (value === '') delete next[name]; else next[name] = ['format', 'min_date', 'max_date'].includes(name) ? value : Number(value); onChange({ validation: next }); };
  const advancedCount = [field.placeholder, field.help_text, field.prefill, field.visible_when, field.required_when, field.variant_ids, Object.keys(v).length ? 1 : null, field.is_active ? null : 1].filter(Boolean).length;
  return <div className="sm-bf-field" data-invalid={Object.values(errors).some(Boolean) || serverErrors.length > 0 || undefined}>
    <div className="sm-bf-head">
      <strong>{index + 1}. {field.label || 'New field'}</strong>
      <small>{field.variant_ids ? `Only ${field.variant_ids.map(variantName).join(', ')}` : 'All variants'}{field.is_active ? '' : ' · inactive'}</small>
      <div className="sm-bf-tools">
        <button type="button" className="sm-btn" aria-label={`Move field ${index + 1} up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} /></button>
        <button type="button" className="sm-btn" aria-label={`Move field ${index + 1} down`} disabled={last} onClick={() => onMove(1)}><ArrowDown size={14} /></button>
        <button type="button" className="sm-btn" aria-label={`Remove field ${index + 1}`} onClick={onRemove}><Trash2 size={14} /></button>
      </div>
    </div>
    <div className="sm-bf-basic">
      <FormField label="Question" id={id('label')} error={errors.label || labelServerError} required>
        <input id={id('label')} value={field.label} maxLength={120} placeholder="e.g. Preferred date" onChange={event => {
          const label = event.target.value;
          const key = !keyLocked && (!field.key || field.key === keyFromLabel(field.label)) ? keyFromLabel(label) : field.key;
          onChange({ label, key });
        }} {...errorProps(id('label'), errors.label || labelServerError)} />
      </FormField>
      <FormField label="Answer type" id={id('type')} required>
        <select id={id('type')} value={field.input_type} onChange={event => onChange({ input_type: event.target.value as BookingInputType })}>
          {config.input_types.map(type => <option key={type} value={type}>{INPUT_TYPE_LABELS[type] ?? type}</option>)}
        </select>
      </FormField>
      <div className="sm-field">
        <span className="sm-field-label" id={id('required-label')}>Answer is</span>
        <div className="sm-segmented" role="radiogroup" aria-labelledby={id('required-label')}>
          <label><input type="radio" name={id('required')} checked={field.is_required} onChange={() => onChange({ is_required: true })} />Mandatory</label>
          <label><input type="radio" name={id('required')} checked={!field.is_required} onChange={() => onChange({ is_required: false })} />Optional</label>
        </div>
      </div>
      {CHOICE_TYPES.includes(field.input_type) && <div className="sm-span"><FormField label={field.input_type === 'checkbox' ? 'Options (leave empty for a single tick box)' : 'Options, one per line'} id={id('options')} error={errors.options || optionsServerError} required={field.input_type !== 'checkbox'}>
        <textarea id={id('options')} rows={3} value={optionText} placeholder={'Option 1\nOption 2'} onChange={event => { setOptionText(event.target.value); onChange({ options: parseOptions(event.target.value) }); }} {...errorProps(id('options'), errors.options || optionsServerError)} />
      </FormField></div>}
      {otherServerErrors.map(message => <p key={message} className="sm-field-error sm-span" role="alert">{message}</p>)}
    </div>
    <details className="sm-collapsible" open={Boolean(errors.key || keyServerError)}>
      <summary>More options <small>{advancedCount ? `${advancedCount} set` : 'Key, hint, conditions, variants'}</small></summary>
      <div className="sm-form sm-bf-advanced">
        <FormField label="Field key" id={id('key')} error={errors.key || keyServerError} required hint={keyLocked ? 'Published key: answers are stored under it, so it cannot be renamed.' : 'Created from the question. Answers are stored under it.'}>
          <input id={id('key')} value={field.key} maxLength={50} readOnly={keyLocked} onChange={event => onChange({ key: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} {...errorProps(id('key'), errors.key || keyServerError)} />
        </FormField>
        <FormField label="Placeholder" id={id('placeholder')}><input id={id('placeholder')} value={field.placeholder || ''} maxLength={120} onChange={event => onChange({ placeholder: event.target.value || null })} /></FormField>
        <FormField label="Help text" id={id('help')}><input id={id('help')} value={field.help_text || ''} maxLength={300} onChange={event => onChange({ help_text: event.target.value || null })} /></FormField>
        <FormField label="Prefill from the customer profile" id={id('prefill')} hint="Only when booking for myself.">
          <select id={id('prefill')} value={field.prefill || ''} onChange={event => onChange({ prefill: (event.target.value || null) as BookingField['prefill'] })}><option value="">No prefill</option>{config.prefill.map(item => <option key={item} value={item}>{item}</option>)}</select>
        </FormField>
        {['text', 'textarea'].includes(field.input_type) && <>
          <FormField label="Format" id={id('format')}><select id={id('format')} value={String(v.format || '')} onChange={event => setValidation('format', event.target.value)}><option value="">Any text</option>{config.formats.map(item => <option key={item} value={item}>{item.replace('_', ' ')}</option>)}</select></FormField>
          <FormField label="Minimum length" id={id('min_length')}><input id={id('min_length')} type="number" min="0" value={v.min_length ?? ''} onChange={event => setValidation('min_length', event.target.value)} /></FormField>
          <FormField label="Maximum length" id={id('max_length')}><input id={id('max_length')} type="number" min="1" value={v.max_length ?? ''} onChange={event => setValidation('max_length', event.target.value)} /></FormField>
        </>}
        {field.input_type === 'number' && <>
          <FormField label="Minimum" id={id('min')}><input id={id('min')} type="number" value={v.min ?? ''} onChange={event => setValidation('min', event.target.value)} /></FormField>
          <FormField label="Maximum" id={id('max')}><input id={id('max')} type="number" value={v.max ?? ''} onChange={event => setValidation('max', event.target.value)} /></FormField>
        </>}
        {field.input_type === 'date' && <>
          <FormField label="Earliest date" id={id('min_date')} hint="YYYY-MM-DD or today"><input id={id('min_date')} value={String(v.min_date || '')} onChange={event => setValidation('min_date', event.target.value)} /></FormField>
          <FormField label="Latest date" id={id('max_date')} hint="YYYY-MM-DD or today"><input id={id('max_date')} value={String(v.max_date || '')} onChange={event => setValidation('max_date', event.target.value)} /></FormField>
        </>}
        <label className="sm-checkbox"><input type="checkbox" checked={field.is_active} onChange={event => onChange({ is_active: event.target.checked })} />Active (untick to hide this question without deleting it)</label>
        <RuleEditor label="Show only when" rule={field.visible_when} keys={others} ops={config.rule_ops} onChange={rule => onChange({ visible_when: rule })} />
        <RuleEditor label="Mandatory only when" rule={field.required_when} keys={others} ops={config.rule_ops} onChange={rule => onChange({ required_when: rule })} />
        {config.variants.length > 1 && <fieldset><legend>Applies to</legend>
          <p className="sm-help">Leave all unticked for every variant. A variant-specific field with the same key as a common field replaces it for that variant.</p>
          {config.variants.map(variant => <label key={variant.id} className="sm-checkbox"><input type="checkbox" checked={Boolean(field.variant_ids?.includes(Number(variant.id)))} onChange={event => { const set = new Set(field.variant_ids || []); if (event.target.checked) set.add(Number(variant.id)); else set.delete(Number(variant.id)); onChange({ variant_ids: set.size ? [...set] : null }); }} />{variant.variant_code || ''} {variant.title}</label>)}
        </fieldset>}
      </div>
    </details>
  </div>;
}

function RuleEditor({ label, rule, keys, ops, onChange }: { label: string; rule: BookingRule | null; keys: string[]; ops: string[]; onChange: (rule: BookingRule | null) => void }) {
  const needsValue = rule && !['filled', 'empty'].includes(rule.op);
  return <fieldset><legend>{label}</legend>
    <label>Field<select value={rule?.field || ''} onChange={event => onChange(event.target.value ? { field: event.target.value, op: rule?.op || 'equals', value: rule?.value ?? '' } : null)}><option value="">Always</option>{keys.map(key => <option key={key} value={key}>{key}</option>)}</select></label>
    {rule && <label>Condition<select value={rule.op} onChange={event => onChange({ ...rule, op: event.target.value as BookingRule['op'] })}>{ops.map(op => <option key={op} value={op}>{op.replace('_', ' ')}</option>)}</select></label>}
    {needsValue && <label>Value{['in', 'not_in'].includes(rule.op) ? ' (comma separated)' : ''}<input value={Array.isArray(rule.value) ? rule.value.join(',') : String(rule.value ?? '')} onChange={event => onChange({ ...rule, value: ['in', 'not_in'].includes(rule.op) ? event.target.value.split(',') : event.target.value })} /></label>}
  </fieldset>;
}

