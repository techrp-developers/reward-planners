import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { dateLabel, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, EmptyState, ErrorState, LoadingState, StatusBadge } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import {
  documentAction, documentVersions, getDocumentConfig, previewDocuments, rollbackDocuments, saveDocumentDraft,
  type BookingRule, type DocumentConfig, type DocumentDefinitionItem, type DocumentPreview,
} from './masterApi';

const blank = (index: number): DocumentDefinitionItem => ({ document_key: '', document_name: '', document_type: null, subject: 'applicant', requirement_type: 'mandatory', condition_rule: null, condition_note: null, applies_to_variant_ids: null, instructions: null, requires_document_number: false, number_label: null, is_expirable: false, sort_order: index + 1 });
const reviewLabel = { editing: 'Draft — not submitted', submitted: 'Waiting for approval', approved: 'Approved — ready to publish' } as const;
const errorList = (err: unknown) => (err as { response?: { data?: { errors?: string[]; warnings?: string[] } } }).response?.data;

/**
 * Document configuration: Draft -> Preview -> Approval -> Publish -> History -> Rollback.
 * Published documents apply to bookings placed afterwards; existing orders keep their frozen
 * requirements. A second Service Manager (or an admin) approves before publishing.
 */
export default function DocumentsTab({ serviceId, onDirty }: { serviceId: number; onDirty?: (dirty: boolean) => void }) {
  const query = useServiceRead('documents', 'config', signal => getDocumentConfig(serviceId, signal), { serviceId });
  const [config, setConfig] = useState<DocumentConfig | null>(null), [error, setError] = useState('');
  const [working, setWorking] = useState<DocumentDefinitionItem[] | null>(null), [dirty, setDirty] = useState(false);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] }), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [text, setText] = useState('');
  const [versions, setVersions] = useState<Awaited<ReturnType<typeof documentVersions>> | null>(null);

  // Adopt refreshed server data only while nothing is being edited; a dirty draft is never replaced.
  const latest = query.data;
  const apply = (data: DocumentConfig) => {
    setConfig(data); setWorking(data.draft ? structuredClone(data.draft.definition.documents) : null); setDirty(false);
    setMessages({ errors: data.draft?.validation.errors || [], warnings: data.draft?.validation.warnings || [] });
  };
  if (latest && latest !== config && !dirty) apply(latest);
  const changedElsewhere = dirty && Boolean(latest && config) && (latest!.draft?.token !== config!.draft?.token || latest!.live.version_no !== config!.live.version_no);
  const load = async () => { setError(''); await query.refetch({ cancelRefetch: false }); };
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);

  if (error || (!config && query.error)) return <section className="sm-panel"><ErrorState message={error || workspaceError(query.error)} retry={() => void load()} /></section>;
  if (!config) return <section className="sm-panel"><LoadingState /></section>;
  const draft = config.draft;
  const variantName = (id: number) => { const v = config.variants.find(item => Number(item.id) === Number(id)); return v ? v.variant_code || v.title : `#${id}`; };
  const edit = (next: DocumentDefinitionItem[]) => { setWorking(next); setDirty(true); setNotice(''); };
  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setNotice('');
    try { await work(); setDirty(false); setText(''); await load(); setNotice(success); }
    catch (err) { const data = errorList(err); setMessages({ errors: data?.errors || [workspaceError(err)], warnings: data?.warnings || [] }); }
    finally { setBusy(false); }
  };
  const save = () => run(async () => { const out = await saveDocumentDraft(serviceId, { definition: { documents: working || [] }, token: draft?.token }); setMessages({ errors: [], warnings: out.warnings }); }, 'Draft saved. Nothing changes for customers until it is approved and published.');
  const act = (action: 'submit' | 'approve' | 'send-back' | 'publish' | 'discard', success: string) => run(() => documentAction(serviceId, action, { token: draft?.token, note: text, reason: text }), success);
  const needsText = !text.trim();

  return <>
    {changedElsewhere && <ConflictNotice message="These documents have been updated elsewhere. Review the latest version before saving."
      onReview={() => { if (window.confirm('Discard your unsaved document changes and load the latest version?')) apply(latest!); }} />}
    <section className="sm-panel">
      <div className="sm-toolbar"><strong>Post-payment documents</strong><small>Live configuration{config.live.version_no ? ` · version ${config.live.version_no}` : ' · not yet published through this workflow'}</small></div>
      <div className="sm-notice">{config.orders_with_frozen_requirements} order(s) keep the document requirements frozen when they were placed.{config.orders_to_freeze_on_publish ? ` ${config.orders_to_freeze_on_publish} older order(s) will be frozen automatically before the next publish.` : ''} Publishing changes documents only for bookings placed afterwards.</div>
      <DocumentTable documents={config.live.documents} variantName={variantName} />
      {!draft && <div className="sm-toolbar"><span /><button className="sm-btn sm-primary" disabled={busy} onClick={() => edit(structuredClone(config.live.documents))}><Plus size={14} />{working ? 'Editing new draft' : 'Start a draft from the live configuration'}</button></div>}
    </section>

    {(draft || working) && <section className="sm-panel">
      <div className="sm-toolbar"><strong>Draft</strong>{draft && <StatusBadge status={reviewLabel[draft.review_state]} />}</div>
      {draft && <p className="sm-help">{draft.source ? `Source: ${draft.source}. ` : ''}{draft.note || ''}{draft.updated_by_name ? ` Last edited by ${draft.updated_by_name} ${dateLabel(draft.updated_at)}.` : ''}{draft.submitted_by_name ? ` Submitted by ${draft.submitted_by_name}.` : ''}{draft.approved_by_name ? ` Approved by ${draft.approved_by_name} ${dateLabel(draft.approved_at || undefined)}.` : ''}</p>}
      {messages.errors.length > 0 && <div className="sm-error" role="alert"><ul>{messages.errors.map(item => <li key={item}>{item}</li>)}</ul></div>}
      {messages.warnings.length > 0 && <div className="sm-notice"><ul>{messages.warnings.map(item => <li key={item}>{item}</li>)}</ul></div>}
      {notice && <div className="sm-success" role="status">{notice}</div>}
      {(working || []).map((doc, index) => <DocumentEditor key={index} doc={doc} index={index} last={index === (working || []).length - 1} config={config}
        onChange={patch => edit((working || []).map((item, i) => (i === index ? { ...item, ...patch } : item)))}
        onMove={step => { const list = [...(working || [])]; const [item] = list.splice(index, 1); list.splice(index + step, 0, item); edit(list.map((d, i) => ({ ...d, sort_order: i + 1 }))); }}
        onRemove={() => edit((working || []).filter((_, i) => i !== index))} />)}
      <div className="sm-toolbar">
        <button className="sm-btn" onClick={() => edit([...(working || []), blank((working || []).length)])}><Plus size={14} />Add document</button>
        <div>
          {dirty && <small>Unsaved changes · </small>}
          <button className="sm-btn sm-primary" disabled={busy || !dirty} onClick={() => void save()}>Save draft</button>
        </div>
      </div>
      {draft && !dirty && <div className="sm-form">
        <label>{draft.review_state === 'editing' ? 'What changed and why (for the approver)' : draft.review_state === 'submitted' ? 'Approval note or reason for sending back' : 'Change reason (required to publish)'}
          <textarea rows={2} maxLength={500} value={text} onChange={event => setText(event.target.value)} /></label>
        <footer>
          {draft.review_state === 'editing' && <button className="sm-btn sm-primary" disabled={busy || needsText || messages.errors.length > 0} onClick={() => void act('submit', 'Submitted for approval.')}>Submit for approval</button>}
          {draft.review_state === 'submitted' && <><button className="sm-btn" disabled={busy || needsText} onClick={() => void act('send-back', 'Sent back for changes.')}>Send back</button><button className="sm-btn sm-primary" disabled={busy} onClick={() => void act('approve', 'Approved. It can now be published.')}>Approve</button></>}
          {draft.review_state === 'approved' && <><button className="sm-btn" disabled={busy || needsText} onClick={() => void act('send-back', 'Approval withdrawn.')}>Withdraw approval</button><button className="sm-btn sm-primary" disabled={busy || needsText} onClick={() => void act('publish', 'Published. New bookings use these documents; existing orders are unchanged.')}>Publish documents</button></>}
          <button className="sm-btn" disabled={busy} onClick={() => void act('discard', 'Draft discarded.')}><Trash2 size={14} />Discard draft</button>
        </footer>
      </div>}
    </section>}

    <Preview serviceId={serviceId} config={config} hasDraft={Boolean(draft)} />

    <section className="sm-panel">
      <div className="sm-toolbar"><strong>History</strong><button className="sm-btn" onClick={() => void documentVersions(serviceId).then(setVersions).catch(err => setError(workspaceError(err)))}>Show published versions</button></div>
      {versions && (versions.length ? <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Version</th><th>State</th><th>Documents</th><th>Published</th><th>Approved by</th><th>Note</th><th /></tr></thead><tbody>
        {versions.map(v => <tr key={v.id}><td>{v.version_no}</td><td>{v.state}</td><td>{v.documents}</td><td>{dateLabel(v.published_at || undefined)}{v.published_by_name ? ` · ${v.published_by_name}` : ''}</td><td>{v.approved_by_name || '—'}</td><td>{v.note || ''}</td>
          <td><button className="sm-btn" disabled={busy || needsText} title={needsText ? 'Enter a change reason above first' : ''} onClick={() => void run(() => rollbackDocuments(serviceId, v.id, { reason: text, use: 'before_publish' }), `A draft restoring the configuration before version ${v.version_no} was created. It needs approval before publishing.`)}><RotateCcw size={14} />Roll back to before this</button></td></tr>)}
      </tbody></table></div> : <EmptyState title="Nothing published through this workflow yet" />)}
      {versions && <label className="sm-form">Rollback reason<textarea rows={2} maxLength={500} value={text} onChange={event => setText(event.target.value)} /></label>}
    </section>
  </>;
}

function DocumentTable({ documents, variantName }: { documents: DocumentDefinitionItem[]; variantName: (id: number) => string }) {
  if (!documents.length) return <EmptyState title="No documents" />;
  return <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Document</th><th>Key</th><th>Requirement</th><th>Variants</th><th>Condition</th><th>Number / expiry</th></tr></thead><tbody>
    {documents.map(doc => <tr key={doc.document_key}><td>{doc.document_name}<br /><small>{doc.instructions || ''}</small></td><td>{doc.document_key}</td><td>{doc.requirement_type}{doc.subject === 'order' ? ' · per service' : ''}</td>
      <td>{doc.applies_to_variant_ids?.length ? doc.applies_to_variant_ids.map(variantName).join(', ') : 'All'}</td>
      <td>{doc.condition_rule ? `${doc.condition_rule.field} ${doc.condition_rule.op.replace('_', ' ')} ${Array.isArray(doc.condition_rule.value) ? doc.condition_rule.value.join(', ') : doc.condition_rule.value ?? ''}` : doc.condition_note || '—'}</td>
      <td>{[doc.requires_document_number ? doc.number_label || 'Number' : '', doc.is_expirable ? 'Expiry date' : ''].filter(Boolean).join(' · ') || '—'}</td></tr>)}
  </tbody></table></div>;
}

function DocumentEditor({ doc, index, last, config, onChange, onMove, onRemove }: { doc: DocumentDefinitionItem; index: number; last: boolean; config: DocumentConfig; onChange: (patch: Partial<DocumentDefinitionItem>) => void; onMove: (step: number) => void; onRemove: () => void }) {
  const rule = doc.condition_rule;
  const setRule = (next: BookingRule | null) => onChange({ condition_rule: next });
  return <details className="sm-panel" open={!doc.document_key}>
    <summary><strong>{index + 1}. {doc.document_name || 'New document'}</strong> <small>{doc.document_key || 'no key'} · {doc.requirement_type}{doc.applies_to_variant_ids?.length ? ` · ${doc.applies_to_variant_ids.length} variant(s)` : ''}</small></summary>
    <div className="sm-form">
      <div className="sm-toolbar"><span /><div>
        <button type="button" className="sm-btn" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} /></button>
        <button type="button" className="sm-btn" aria-label="Move down" disabled={last} onClick={() => onMove(1)}><ArrowDown size={14} /></button>
        <button type="button" className="sm-btn" onClick={onRemove}><Trash2 size={14} />Remove</button>
      </div></div>
      <label>Document name<input value={doc.document_name} maxLength={255} onChange={event => onChange({ document_name: event.target.value })} /></label>
      <label>Stable key (orders and uploads are stored under it)<input value={doc.document_key} maxLength={100} onChange={event => onChange({ document_key: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} /></label>
      <label>Document type (optional, e.g. identity, address)<input value={doc.document_type || ''} maxLength={50} onChange={event => onChange({ document_type: event.target.value || null })} /></label>
      <label>Whose document<select value={doc.subject} onChange={event => onChange({ subject: event.target.value as DocumentDefinitionItem['subject'] })}><option value="applicant">The applicant (shared across that person's services)</option><option value="order">This service only (uploaded per service)</option></select></label>
      <label>Requirement<select value={doc.requirement_type} onChange={event => onChange({ requirement_type: event.target.value as DocumentDefinitionItem['requirement_type'] })}><option value="mandatory">Mandatory</option><option value="conditional">Conditional</option><option value="optional">Optional</option></select></label>
      {doc.requirement_type === 'conditional' && <fieldset><legend>Mandatory only when the booking answer</legend>
        <label>Field<select value={rule?.field || ''} onChange={event => setRule(event.target.value ? { field: event.target.value, op: rule?.op || 'equals', value: rule?.value ?? '' } : null)}><option value="">No rule (show the note; optional)</option>{config.condition_fields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}</select></label>
        {rule && <label>Condition<select value={rule.op} onChange={event => setRule({ ...rule, op: event.target.value as BookingRule['op'] })}>{config.rule_ops.map(op => <option key={op} value={op}>{op.replace('_', ' ')}</option>)}</select></label>}
        {rule && !['filled', 'empty'].includes(rule.op) && <label>Value{['in', 'not_in'].includes(rule.op) ? ' (comma separated)' : ''}<input value={Array.isArray(rule.value) ? rule.value.join(',') : String(rule.value ?? '')} onChange={event => setRule({ ...rule, value: ['in', 'not_in'].includes(rule.op) ? event.target.value.split(',') : event.target.value })} /></label>}
        {!config.condition_fields.length && <p className="sm-help">Publish a booking form to base conditions on its answers.</p>}
        <label>Condition note shown to the customer<input value={doc.condition_note || ''} maxLength={500} onChange={event => onChange({ condition_note: event.target.value || null })} /></label>
      </fieldset>}
      {config.variants.length > 1 && <fieldset><legend>Variants (none ticked = all)</legend>{config.variants.map(variant => <label key={variant.id} className="sm-checkbox"><input type="checkbox" checked={Boolean(doc.applies_to_variant_ids?.includes(Number(variant.id)))} onChange={event => { const set = new Set(doc.applies_to_variant_ids || []); if (event.target.checked) set.add(Number(variant.id)); else set.delete(Number(variant.id)); onChange({ applies_to_variant_ids: set.size ? [...set] : null }); }} />{variant.variant_code || ''} {variant.title}{Number(variant.status) ? '' : ' (inactive)'}</label>)}</fieldset>}
      <label>Instructions for the customer<input value={doc.instructions || ''} maxLength={500} onChange={event => onChange({ instructions: event.target.value || null })} /></label>
      <label className="sm-checkbox"><input type="checkbox" checked={doc.requires_document_number} onChange={event => onChange({ requires_document_number: event.target.checked })} />Ask for the document number</label>
      {doc.requires_document_number && <label>Number label<input value={doc.number_label || ''} maxLength={100} placeholder="e.g. PAN number" onChange={event => onChange({ number_label: event.target.value || null })} /></label>}
      <label className="sm-checkbox"><input type="checkbox" checked={doc.is_expirable} onChange={event => onChange({ is_expirable: event.target.checked })} />Ask for the expiry date</label>
    </div>
  </details>;
}

/** Effective Documents Preview: what a customer would be asked for, with sample booking answers. */
function Preview({ serviceId, config, hasDraft }: { serviceId: number; config: DocumentConfig; hasDraft: boolean }) {
  const [source, setSource] = useState<'draft' | 'live'>(hasDraft ? 'draft' : 'live'), [variant, setVariant] = useState<string>(String(config.variants[0]?.id ?? ''));
  const [answers, setAnswers] = useState<Record<string, string>>({}), [result, setResult] = useState<DocumentPreview | null>(null), [error, setError] = useState('');
  const show = async () => { setError(''); try { setResult(await previewDocuments(serviceId, { source, variant_id: variant ? Number(variant) : null, answers })); } catch (err) { setError(workspaceError(err)); } };
  return <section className="sm-panel">
    <div className="sm-toolbar"><strong>Effective documents preview</strong></div>
    <div className="sm-form">
      <label>Configuration<select value={source} onChange={event => setSource(event.target.value as 'draft' | 'live')}><option value="live">Live (customers today)</option>{hasDraft && <option value="draft">Draft</option>}</select></label>
      <label>Variant<select value={variant} onChange={event => setVariant(event.target.value)}>{config.variants.map(v => <option key={v.id} value={v.id}>{v.variant_code || ''} {v.title}</option>)}</select></label>
      {config.condition_fields.map(field => <label key={field.key}>Sample answer: {field.label}{field.options?.length ? <select value={answers[field.key] || ''} onChange={event => setAnswers({ ...answers, [field.key]: event.target.value })}><option value="">(no answer)</option>{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input value={answers[field.key] || ''} onChange={event => setAnswers({ ...answers, [field.key]: event.target.value })} />}</label>)}
      <footer><button className="sm-btn sm-primary" onClick={() => void show()}><Eye size={14} />Preview</button></footer>
    </div>
    {error && <ErrorState message={error} />}
    {result && <>
      <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Requested document</th><th>Requirement</th><th>Note</th></tr></thead><tbody>
        {result.documents.map(doc => <tr key={doc.document_key}><td>{doc.document_name}</td><td>{doc.requirement}</td><td>{[doc.condition_note, doc.instructions, doc.requires_document_number ? doc.number_label : '', doc.is_expirable ? 'Expiry date' : ''].filter(Boolean).join(' · ') || '—'}</td></tr>)}
      </tbody></table>{!result.documents.length && <EmptyState title="No documents would be requested" />}</div>
      {result.excluded.length > 0 && <p className="sm-help">Not requested: {result.excluded.map(doc => `${doc.document_name} (${doc.reason})`).join('; ')}</p>}
    </>}
  </section>;
}
