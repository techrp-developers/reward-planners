import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { dateLabel, workspaceError } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '../shared/WorkspaceUI';
import {
  bookingFormAction, getBookingForm, bookingFormVersions, restoreBookingForm, saveBookingFormDraft, saveDocumentRules,
  type BookingDefinition, type BookingDocument, type BookingField, type BookingFormConfig, type BookingRule,
} from './masterApi';

const blankField = (index: number): BookingField => ({ key: '', label: '', input_type: 'text', placeholder: null, help_text: null, options: null, is_required: false, visible_when: null, required_when: null, validation: {}, prefill: null, variant_ids: null, sort_order: index, is_active: true });
const OPTION_TYPES = ['dropdown', 'radio', 'checkbox'];
const optionsText = (field: BookingField) => (field.options || []).map(option => option.value === option.label ? option.value : `${option.value}|${option.label}`).join('\n');
const parseOptions = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean).map(line => { const [value, label] = line.split('|'); return { value: value.trim(), label: (label ?? value).trim() }; });
const ruleText = (rule: BookingRule | null) => rule ? `${rule.field} ${rule.op.replace('_', ' ')}${rule.value == null ? '' : ` ${Array.isArray(rule.value) ? rule.value.join(', ') : rule.value}`}` : '';

/**
 * Booking Form Configuration — the details collected after Book Now / Continue Booking for
 * paid services. Enquiry-only services keep using the enquiry form. Changes are saved as a
 * draft and reach customers only when published; orders keep the version they were booked with.
 */
export default function BookingFormTab({ serviceId }: { serviceId: number }) {
  const [config, setConfig] = useState<BookingFormConfig | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<BookingDefinition | null>(null), [dirty, setDirty] = useState(false);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] }), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [reason, setReason] = useState(''), [versions, setVersions] = useState<Awaited<ReturnType<typeof bookingFormVersions>> | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await getBookingForm(serviceId);
      setConfig(data); setWorking(structuredClone((data.draft || data.published)?.definition || { fields: [], settings: { address_requirement: 'billing', allow_someone_else: true } })); setDirty(false);
    } catch (err) { setError(workspaceError(err)); } finally { setLoading(false); }
  }, [serviceId]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <section className="sm-panel"><ErrorState message={error} retry={() => void load()} /></section>;
  if (loading || !config || !working) return <section className="sm-panel"><LoadingState /></section>;

  const variantName = (id: number) => { const v = config.variants.find(item => Number(item.id) === Number(id)); return v ? v.variant_code || v.title : `#${id}`; };
  const update = (next: BookingDefinition) => { setWorking(next); setDirty(true); setNotice(''); };
  const setField = (index: number, patch: Partial<BookingField>) => update({ ...working, fields: working.fields.map((field, i) => i === index ? { ...field, ...patch } : field) });
  const move = (index: number, delta: number) => { const fields = [...working.fields]; const [item] = fields.splice(index, 1); fields.splice(index + delta, 0, item); update({ ...working, fields: fields.map((field, i) => ({ ...field, sort_order: i })) }); };
  const fail = (err: unknown) => {
    const data = (err as { response?: { data?: { errors?: string[]; warnings?: string[] } } }).response?.data;
    setMessages({ errors: data?.errors?.length ? data.errors : [workspaceError(err)], warnings: data?.warnings || [] });
  };
  const run = async (work: () => Promise<string>) => { setBusy(true); setMessages({ errors: [], warnings: [] }); try { const message = await work(); setNotice(message); } catch (err) { fail(err); } finally { setBusy(false); } };

  const saveDraft = () => run(async () => {
    const result = await saveBookingFormDraft(serviceId, { definition: working, token: config.draft?.token });
    setMessages({ errors: [], warnings: result.warnings }); await load(); return 'Draft saved. Customers still see the published form until you publish.';
  });
  const publish = () => run(async () => {
    if (dirty) await saveBookingFormDraft(serviceId, { definition: working, token: config.draft?.token });
    const fresh = await getBookingForm(serviceId);
    const result = await bookingFormAction(serviceId, 'publish', { reason, token: fresh.draft?.token });
    setReason(''); await load(); return `Version ${result.version_no} published. New bookings use it; existing orders keep the version they were booked with.`;
  });
  const discard = () => run(async () => { await bookingFormAction(serviceId, 'discard', { reason: reason || 'Draft discarded' }); await load(); return 'Draft discarded.'; });

  return <>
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
      {messages.errors.length > 0 && <div role="alert" className="sm-error-text"><strong>Fix before saving:</strong><ul>{messages.errors.map(item => <li key={item}>{item}</li>)}</ul></div>}
      {messages.warnings.length > 0 && <div className="sm-notice"><strong>Review:</strong><ul>{messages.warnings.map(item => <li key={item}>{item}</li>)}</ul></div>}

      <fieldset className="sm-form"><legend>Booking settings</legend>
        <label>Address needed at Review &amp; Pay<select value={working.settings.address_requirement} onChange={event => update({ ...working, settings: { ...working.settings, address_requirement: event.target.value as 'billing' | 'service_location' } })}>
          <option value="billing">Billing address only (most services)</option><option value="service_location">Service location (visit, inspection or delivery at an address)</option>
        </select></label>
        <label className="sm-checkbox"><input type="checkbox" checked={working.settings.allow_someone_else} onChange={event => update({ ...working, settings: { ...working.settings, allow_someone_else: event.target.checked } })} />Allow booking for someone else (the signed-in customer remains the order owner)</label>
      </fieldset>

      {working.fields.map((field, index) => <FieldEditor key={index} index={index} field={field} config={config} allKeys={working.fields.map(item => item.key).filter(Boolean)}
        onChange={patch => setField(index, patch)} onMove={delta => move(index, delta)} last={index === working.fields.length - 1}
        onRemove={() => update({ ...working, fields: working.fields.filter((_, i) => i !== index) })} variantName={variantName} />)}
      {!working.fields.length && <EmptyState title="No additional booking fields" description="Only applicant details are collected. Add fields for the service-specific information your team needs." />}
      <button className="sm-btn" disabled={working.fields.length >= 40} onClick={() => update({ ...working, fields: [...working.fields, blankField(working.fields.length)] })}><Plus size={15} />Add field</button>

      <div className="sm-form">
        <label>Change reason (required to publish)<textarea rows={2} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <footer>
          {config.draft && <button className="sm-btn" disabled={busy} onClick={() => void discard()}><Trash2 size={15} />Discard draft</button>}
          <button className="sm-btn sm-primary" disabled={busy || !reason.trim() || (!config.draft && !dirty)} onClick={() => void publish()}>{busy ? 'Working…' : 'Publish booking form'}</button>
        </footer>
        <p className="sm-help">{config.orders_with_snapshot} order(s) have booking details frozen at the time of booking; publishing does not change them.</p>
      </div>
    </section>

    {versions && <section className="sm-panel"><div className="sm-toolbar"><strong>Version history</strong><button className="sm-btn" onClick={() => setVersions(null)}>Close</button></div>
      <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Version</th><th>State</th><th>Published</th><th>By</th><th>Reason</th><th /></tr></thead><tbody>
        {versions.map(row => <tr key={row.id}><td>{row.version_no}</td><td><StatusBadge status={row.state} /></td><td>{dateLabel(row.published_at || undefined)}</td><td>{row.published_by_name || '—'}</td><td>{row.note || '—'}</td>
          <td><button className="sm-btn" disabled={busy || !reason.trim()} title={reason.trim() ? '' : 'Enter a change reason first'} onClick={() => void run(async () => { await restoreBookingForm(serviceId, row.id, reason); setVersions(null); await load(); return `Version ${row.version_no} copied into a new draft. Review and publish it to apply.`; })}><RotateCcw size={14} />Restore as draft</button></td></tr>)}
      </tbody></table>{!versions.length && <EmptyState title="No published versions yet" />}</div></section>}

    <DocumentRules config={config} variantName={variantName} fieldKeys={(config.published?.definition.fields || []).map(field => field.key)} onSaved={message => { setNotice(message); void load(); }} />
  </>;
}

function FieldEditor({ field, index, config, allKeys, onChange, onMove, onRemove, last, variantName }: {
  field: BookingField; index: number; config: BookingFormConfig; allKeys: string[]; last: boolean;
  onChange: (patch: Partial<BookingField>) => void; onMove: (delta: number) => void; onRemove: () => void; variantName: (id: number) => string;
}) {
  const others = allKeys.filter(key => key !== field.key);
  const v = field.validation || {};
  const setValidation = (name: string, value: string) => { const next: Record<string, string | number> = { ...v }; if (value === '') delete next[name]; else next[name] = ['format', 'min_date', 'max_date'].includes(name) ? value : Number(value); onChange({ validation: next }); };
  return <details className="sm-panel" open={!field.key}>
    <summary><strong>{index + 1}. {field.label || 'New field'}</strong> <small>{field.key || 'no key'} · {field.input_type}{field.is_required ? ' · mandatory' : ''}{field.variant_ids ? ` · only ${field.variant_ids.map(variantName).join(', ')}` : ''}{field.is_active ? '' : ' · inactive'}</small></summary>
    <div className="sm-form">
      <div className="sm-toolbar"><span /><div>
        <button type="button" className="sm-btn" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} /></button>
        <button type="button" className="sm-btn" aria-label="Move down" disabled={last} onClick={() => onMove(1)}><ArrowDown size={14} /></button>
        <button type="button" className="sm-btn" onClick={onRemove}><Trash2 size={14} />Remove</button>
      </div></div>
      <label>Label shown to customers<input value={field.label} maxLength={120} onChange={event => onChange({ label: event.target.value })} /></label>
      <label>Stable key (lowercase, never rename once published — answers are stored under it)<input value={field.key} maxLength={50} pattern="[a-z][a-z0-9_]{1,49}" onChange={event => onChange({ key: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} /></label>
      <label>Input type<select value={field.input_type} onChange={event => onChange({ input_type: event.target.value as BookingField['input_type'] })}>{config.input_types.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
      {OPTION_TYPES.includes(field.input_type) && <label>Options (one per line, optionally value|label){field.input_type === 'checkbox' ? ' — leave empty for a single yes/no tick box' : ''}<textarea rows={3} defaultValue={optionsText(field)} onBlur={event => onChange({ options: parseOptions(event.target.value) })} /></label>}
      <label>Placeholder<input value={field.placeholder || ''} maxLength={120} onChange={event => onChange({ placeholder: event.target.value || null })} /></label>
      <label>Help text<input value={field.help_text || ''} maxLength={300} onChange={event => onChange({ help_text: event.target.value || null })} /></label>
      <label className="sm-checkbox"><input type="checkbox" checked={field.is_required} onChange={event => onChange({ is_required: event.target.checked })} />Mandatory</label>
      <label className="sm-checkbox"><input type="checkbox" checked={field.is_active} onChange={event => onChange({ is_active: event.target.checked })} />Active</label>
      <label>Prefill from the customer profile (only when booking for myself)<select value={field.prefill || ''} onChange={event => onChange({ prefill: (event.target.value || null) as BookingField['prefill'] })}><option value="">No prefill</option>{config.prefill.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
      <fieldset><legend>Validation</legend>
        {['text', 'textarea'].includes(field.input_type) && <label>Format<select value={String(v.format || '')} onChange={event => setValidation('format', event.target.value)}><option value="">Any text</option>{config.formats.map(item => <option key={item} value={item}>{item.replace('_', ' ')}</option>)}</select></label>}
        {['text', 'textarea'].includes(field.input_type) && <><label>Minimum length<input type="number" min="0" value={v.min_length ?? ''} onChange={event => setValidation('min_length', event.target.value)} /></label><label>Maximum length<input type="number" min="1" value={v.max_length ?? ''} onChange={event => setValidation('max_length', event.target.value)} /></label></>}
        {field.input_type === 'number' && <><label>Minimum<input type="number" value={v.min ?? ''} onChange={event => setValidation('min', event.target.value)} /></label><label>Maximum<input type="number" value={v.max ?? ''} onChange={event => setValidation('max', event.target.value)} /></label></>}
        {field.input_type === 'date' && <><label>Earliest date (YYYY-MM-DD or today)<input value={String(v.min_date || '')} onChange={event => setValidation('min_date', event.target.value)} /></label><label>Latest date (YYYY-MM-DD or today)<input value={String(v.max_date || '')} onChange={event => setValidation('max_date', event.target.value)} /></label></>}
      </fieldset>
      <RuleEditor label="Show only when" rule={field.visible_when} keys={others} ops={config.rule_ops} onChange={rule => onChange({ visible_when: rule })} />
      <RuleEditor label="Mandatory only when" rule={field.required_when} keys={others} ops={config.rule_ops} onChange={rule => onChange({ required_when: rule })} />
      {config.variants.length > 1 && <fieldset><legend>Applies to</legend>
        <p className="sm-help">Leave all unticked for every variant. A variant-specific field with the same key as a common field replaces it for that variant.</p>
        {config.variants.map(variant => <label key={variant.id} className="sm-checkbox"><input type="checkbox" checked={Boolean(field.variant_ids?.includes(Number(variant.id)))} onChange={event => { const set = new Set(field.variant_ids || []); if (event.target.checked) set.add(Number(variant.id)); else set.delete(Number(variant.id)); onChange({ variant_ids: set.size ? [...set] : null }); }} />{variant.variant_code || ''} {variant.title}</label>)}
      </fieldset>}
    </div>
  </details>;
}

function RuleEditor({ label, rule, keys, ops, onChange }: { label: string; rule: BookingRule | null; keys: string[]; ops: string[]; onChange: (rule: BookingRule | null) => void }) {
  const needsValue = rule && !['filled', 'empty'].includes(rule.op);
  return <fieldset><legend>{label}</legend>
    <label>Field<select value={rule?.field || ''} onChange={event => onChange(event.target.value ? { field: event.target.value, op: rule?.op || 'equals', value: rule?.value ?? '' } : null)}><option value="">Always</option>{keys.map(key => <option key={key} value={key}>{key}</option>)}</select></label>
    {rule && <label>Condition<select value={rule.op} onChange={event => onChange({ ...rule, op: event.target.value as BookingRule['op'] })}>{ops.map(op => <option key={op} value={op}>{op.replace('_', ' ')}</option>)}</select></label>}
    {needsValue && <label>Value{['in', 'not_in'].includes(rule.op) ? ' (comma separated)' : ''}<input value={Array.isArray(rule.value) ? rule.value.join(',') : String(rule.value ?? '')} onChange={event => onChange({ ...rule, value: ['in', 'not_in'].includes(rule.op) ? event.target.value.split(',') : event.target.value })} /></label>}
  </fieldset>;
}

function DocumentRules({ config, fieldKeys, variantName, onSaved }: { config: BookingFormConfig; fieldKeys: string[]; variantName: (id: number) => string; onSaved: (message: string) => void }) {
  const [editing, setEditing] = useState<BookingDocument | null>(null);
  return <section className="sm-panel">
    <div className="sm-toolbar"><strong>Post-payment documents</strong><small>Requested after payment. Orders keep the requirements in force when they were placed.</small></div>
    <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Document</th><th>Requirement</th><th>Variants</th><th>Condition</th><th>Document number</th><th /></tr></thead><tbody>
      {config.documents.map(doc => <tr key={doc.id}><td>{doc.document_name}<br /><small>{doc.instructions || ''}</small></td><td>{doc.requirement_type}</td>
        <td>{doc.applies_to_variant_ids?.length ? doc.applies_to_variant_ids.map(variantName).join(', ') : 'All'}</td>
        <td>{doc.condition_rule ? ruleText(doc.condition_rule) : doc.condition_note || '—'}</td><td>{Number(doc.requires_document_number) ? doc.number_label || 'Required' : '—'}</td>
        <td><button className="sm-btn" onClick={() => setEditing(doc)}>Edit rules</button></td></tr>)}
    </tbody></table>{!config.documents.length && <EmptyState title="No documents" description="Add documents in Manage documents; then set their booking rules here." />}</div>
    {editing && <DocumentRuleForm key={editing.id} doc={editing} config={config} fieldKeys={fieldKeys} onClose={() => setEditing(null)} onSaved={message => { setEditing(null); onSaved(message); }} />}
  </section>;
}

function DocumentRuleForm({ doc, config, fieldKeys, onClose, onSaved }: { doc: BookingDocument; config: BookingFormConfig; fieldKeys: string[]; onClose: () => void; onSaved: (message: string) => void }) {
  const [state, setState] = useState({ requirement_type: doc.requirement_type, applies_to_variant_ids: doc.applies_to_variant_ids || [], condition_rule: doc.condition_rule, instructions: doc.instructions || '', requires_document_number: Boolean(Number(doc.requires_document_number)), number_label: doc.number_label || '', reason: '' });
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true); setError('');
    try { await saveDocumentRules(doc.id, { ...state, condition_rule: state.requirement_type === 'conditional' ? state.condition_rule : null }); onSaved(`Rules for ${doc.document_name} saved. They apply to orders placed from now on.`); }
    catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <div className="sm-form">
    <h4>{doc.document_name}</h4>
    <label>Requirement<select value={state.requirement_type} onChange={event => setState({ ...state, requirement_type: event.target.value })}><option value="mandatory">Mandatory</option><option value="conditional">Conditional (mandatory only when the condition matches)</option><option value="optional">Optional</option></select></label>
    {state.requirement_type === 'conditional' && <RuleEditor label="Required when the booking answer" rule={state.condition_rule} keys={fieldKeys} ops={config.rule_ops} onChange={rule => setState({ ...state, condition_rule: rule })} />}
    {state.requirement_type === 'conditional' && !fieldKeys.length && <p className="sm-help">Publish a booking form first to base conditions on its answers. Without a rule the existing condition note is shown and the legacy mandatory flag is used.</p>}
    {config.variants.length > 1 && <fieldset><legend>Variants (none ticked = all)</legend>{config.variants.map(variant => <label key={variant.id} className="sm-checkbox"><input type="checkbox" checked={state.applies_to_variant_ids.includes(Number(variant.id))} onChange={event => setState({ ...state, applies_to_variant_ids: event.target.checked ? [...state.applies_to_variant_ids, Number(variant.id)] : state.applies_to_variant_ids.filter(id => id !== Number(variant.id)) })} />{variant.variant_code || ''} {variant.title}</label>)}</fieldset>}
    <label>Instructions for the customer<input maxLength={500} value={state.instructions} onChange={event => setState({ ...state, instructions: event.target.value })} /></label>
    <label className="sm-checkbox"><input type="checkbox" checked={state.requires_document_number} onChange={event => setState({ ...state, requires_document_number: event.target.checked })} />Ask for the document number</label>
    {state.requires_document_number && <label>Number label<input maxLength={100} value={state.number_label} placeholder="e.g. PAN number" onChange={event => setState({ ...state, number_label: event.target.value })} /></label>}
    <label>Change reason<textarea rows={2} maxLength={500} value={state.reason} onChange={event => setState({ ...state, reason: event.target.value })} /></label>
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn" onClick={onClose}>Cancel</button><button className="sm-btn sm-primary" disabled={saving || !state.reason.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save rules'}</button></footer>
  </div>;
}
