import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { dateLabel, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, EmptyState, ErrorState, LoadingState, StatusBadge } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import {
  documentAction, documentVersions, getDocumentConfig, getDocumentSuggestions, previewDocuments, rollbackDocuments, saveDocumentDraft,
  type DocumentConfig, type DocumentDefinitionItem, type DocumentPreview, type DocumentSuggestion,
} from './masterApi';
import { uniqueKey } from './formFieldRules';

const blank = (index: number): DocumentDefinitionItem => ({ document_key: '', document_name: '', document_type: null, subject: 'applicant', requirement_type: 'mandatory', condition_rule: null, condition_note: null, applies_to_variant_ids: null, instructions: null, requires_document_number: false, number_label: null, is_expirable: false, sort_order: index + 1 });
const errorList = (err: unknown) => (err as { response?: { data?: { errors?: string[]; warnings?: string[] } } }).response?.data;
/** New documents get their key from the name (Aadhaar card -> aadhaar_card); saved keys never change. */
const withKeys = (documents: DocumentDefinitionItem[]) => {
  const taken = new Set(documents.map(doc => doc.document_key).filter(Boolean));
  return documents.map(doc => {
    if (doc.document_key) return doc;
    const document_key = uniqueKey(doc.document_name, taken, 'document');
    taken.add(document_key);
    return { ...doc, document_key };
  });
};

/**
 * Required documents: one simple list. Add, edit or remove documents, then publish. Publishing
 * applies to bookings placed afterwards; existing orders keep their frozen requirements.
 */
export default function DocumentsTab({ serviceId, onDirty }: { serviceId: number; onDirty?: (dirty: boolean) => void }) {
  const query = useServiceRead('documents', 'config', signal => getDocumentConfig(serviceId, signal), { serviceId });
  const [config, setConfig] = useState<DocumentConfig | null>(null), [error, setError] = useState('');
  const [working, setWorking] = useState<DocumentDefinitionItem[]>([]), [dirty, setDirty] = useState(false);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] }), [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false), [text, setText] = useState('');
  const [versions, setVersions] = useState<Awaited<ReturnType<typeof documentVersions>> | null>(null);
  const [suggestions, setSuggestions] = useState<DocumentSuggestion[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    getDocumentSuggestions(controller.signal).then(rows => setSuggestions(Array.isArray(rows) ? rows : [])).catch(() => setSuggestions([]));
    return () => controller.abort();
  }, []);

  // Adopt refreshed server data only while nothing is being edited; unsaved edits are never replaced.
  const latest = query.data;
  const apply = (data: DocumentConfig) => {
    setConfig(data); setWorking(structuredClone(data.draft ? data.draft.definition.documents : data.live.documents)); setDirty(false);
    setMessages({ errors: data.draft?.validation.errors || [], warnings: data.draft?.validation.warnings || [] });
  };
  if (latest && latest !== config && !dirty) apply(latest);
  const changedElsewhere = dirty && Boolean(latest && config) && (latest!.draft?.token !== config!.draft?.token || latest!.live.version_no !== config!.live.version_no);
  const load = async () => { setError(''); await query.refetch({ cancelRefetch: false }); };
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);

  if (error || (!config && query.error)) return <section className="sm-panel"><ErrorState message={error || workspaceError(query.error)} retry={() => void load()} /></section>;
  if (!config) return <section className="sm-panel"><LoadingState /></section>;
  const draft = config.draft;
  // Keys already stored (live or in the draft) are locked: orders and uploads are filed under them.
  const savedKeys = new Set([...config.live.documents, ...(draft?.definition.documents || [])].map(doc => doc.document_key));
  const edit = (next: DocumentDefinitionItem[]) => { setWorking(next); setDirty(true); setNotice(''); };
  const invalidVariantScope = working.some(doc => Array.isArray(doc.applies_to_variant_ids) && doc.applies_to_variant_ids.length === 0);
  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setNotice('');
    try { await work(); setDirty(false); setText(''); await load(); setNotice(success); }
    catch (err) { const data = errorList(err); setMessages({ errors: data?.errors || [workspaceError(err)], warnings: data?.warnings || [] }); }
    finally { setBusy(false); }
  };
  const definition = () => ({ documents: withKeys(working) });
  const save = () => run(async () => { const out = await saveDocumentDraft(serviceId, { definition: definition(), token: draft?.token }); setMessages({ errors: [], warnings: out.warnings }); }, 'Draft saved. Nothing changes for customers until you publish.');
  const reason = text.trim() || 'Published from Service Master';
  // Unsaved edits are saved first, then the saved draft is published in the same click.
  const publish = () => run(async () => {
    let token = draft?.token;
    if (dirty || !draft) token = (await saveDocumentDraft(serviceId, { definition: definition(), token })).draft.token;
    await documentAction(serviceId, 'publish', { token, reason });
  }, 'Published. New bookings use these documents; existing orders are unchanged.');
  const discard = () => run(() => documentAction(serviceId, 'discard', { token: draft?.token, reason: 'Draft discarded' }), 'Draft discarded.');
  const listId = `document-suggestions-${serviceId}`;

  return <>
    {changedElsewhere && <ConflictNotice message="These documents have been updated elsewhere. Review the latest version before saving."
      onReview={() => { if (window.confirm('Discard your unsaved document changes and load the latest version?')) apply(latest!); }} />}
    <section className="sm-panel">
      <div className="sm-toolbar"><strong>Required documents</strong>
        {draft || dirty ? <StatusBadge status="Draft — not published" /> : <small>{config.live.version_no ? `Live · version ${config.live.version_no}` : 'Live'}</small>}</div>
      <p className="sm-help">Customers upload these after payment. Changes apply to new bookings once you publish; existing orders keep what they were asked for.</p>
      {messages.errors.length > 0 && <div className="sm-error" role="alert"><ul>{messages.errors.map(item => <li key={item}>{item}</li>)}</ul></div>}
      {messages.warnings.length > 0 && <div className="sm-notice"><ul>{messages.warnings.map(item => <li key={item}>{item}</li>)}</ul></div>}
      {notice && <div className="sm-success" role="status">{notice}</div>}
      <datalist id={listId}>{suggestions.map(item => <option key={item.document_key} value={item.document_name}>{item.used_by > 1 ? `Used by ${item.used_by} services` : undefined}</option>)}</datalist>
      {!working.length && <EmptyState title="No documents yet" description="Add the documents customers must upload, e.g. Aadhaar card or PAN card." />}
      {working.map((doc, index) => <DocumentEditor key={index} doc={doc} index={index} last={index === working.length - 1} listId={listId}
        locked={Boolean(doc.document_key) && savedKeys.has(doc.document_key)} suggestions={suggestions} variants={config.variants}
        onChange={patch => edit(working.map((item, i) => (i === index ? { ...item, ...patch } : item)))}
        onMove={step => { const list = [...working]; const [item] = list.splice(index, 1); list.splice(index + step, 0, item); edit(list.map((d, i) => ({ ...d, sort_order: i + 1 }))); }}
        onRemove={() => edit(working.filter((_, i) => i !== index))} />)}
      {invalidVariantScope && <p className="sm-error-text" role="alert">Select at least one variant for every variant-specific document.</p>}
      <div className="sm-toolbar">
        <button className="sm-btn" onClick={() => edit([...working, blank(working.length)])}><Plus size={14} />Add document</button>
        <div>{dirty && <small>Unsaved changes · </small>}<button className="sm-btn" disabled={busy || !dirty || invalidVariantScope} onClick={() => void save()}>Save draft</button></div>
      </div>
      <div className="sm-form">
        <label>Change note <span className="sm-optional">(optional, shown in history)</span>
          <textarea rows={2} maxLength={500} value={text} placeholder="e.g. Added Aadhaar for applicants above 18" onChange={event => setText(event.target.value)} /></label>
        <footer>
          {draft && <button className="sm-btn" disabled={busy} onClick={() => { if (window.confirm('Discard this draft? The live documents stay unchanged.')) void discard(); }}><Trash2 size={14} />Discard draft</button>}
          <button className="sm-btn sm-primary" disabled={busy || invalidVariantScope || (!dirty && !draft) || (messages.errors.length > 0 && !dirty)} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish documents'}</button>
        </footer>
      </div>
    </section>

    <details className="sm-panel">
      <summary><strong>Preview &amp; history</strong> <small>Check what a customer is asked for, or roll back</small></summary>
      <Preview serviceId={serviceId} config={config} hasDraft={Boolean(draft)} />
      <div className="sm-toolbar"><strong>History</strong><button className="sm-btn" onClick={() => void documentVersions(serviceId).then(setVersions).catch(err => setError(workspaceError(err)))}>Show published versions</button></div>
      {versions && (versions.length ? <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Version</th><th>State</th><th>Documents</th><th>Published</th><th>Note</th><th /></tr></thead><tbody>
        {versions.map(v => <tr key={v.id}><td>{v.version_no}</td><td>{v.state}</td><td>{v.documents}</td><td>{dateLabel(v.published_at || undefined)}{v.published_by_name ? ` · ${v.published_by_name}` : ''}</td><td>{v.note || ''}</td>
          <td><button className="sm-btn" disabled={busy} onClick={() => void run(() => rollbackDocuments(serviceId, v.id, { reason: text.trim() || `Rollback to before version ${v.version_no}`, use: 'before_publish' }), `A draft restoring the configuration before version ${v.version_no} was created. Review it and publish.`)}><RotateCcw size={14} />Roll back to before this</button></td></tr>)}
      </tbody></table></div> : <EmptyState title="Nothing published through this workflow yet" />)}
    </details>
  </>;
}

function DocumentEditor({ doc, index, last, listId, locked, suggestions, variants, onChange, onMove, onRemove }: {
  doc: DocumentDefinitionItem; index: number; last: boolean; listId: string; locked: boolean; suggestions: DocumentSuggestion[];
  variants: DocumentConfig['variants'];
  onChange: (patch: Partial<DocumentDefinitionItem>) => void; onMove: (step: number) => void; onRemove: () => void;
}) {
  const id = (name: string) => `doc-${index}-${name}`;
  // Picking a suggested name reuses that document's key and settings, so an applicant's Aadhaar
  // uploaded for one service is recognised for the others. Saved documents keep their key.
  const setName = (name: string) => {
    if (locked) { onChange({ document_name: name }); return; }
    const match = suggestions.find(item => item.document_name.trim().toLowerCase() === name.trim().toLowerCase());
    onChange(match
      ? { document_name: name, document_key: match.document_key, document_type: doc.document_type || match.document_type, subject: match.subject, instructions: doc.instructions || match.instructions }
      : { document_name: name, document_key: '' });
  };
  return <fieldset className="sm-panel sm-form">
    <legend>{index + 1}. {doc.document_name || 'New document'}</legend>
    <div className="sm-toolbar"><span /><div>
      <button type="button" className="sm-btn" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} /></button>
      <button type="button" className="sm-btn" aria-label="Move down" disabled={last} onClick={() => onMove(1)}><ArrowDown size={14} /></button>
      <button type="button" className="sm-btn" onClick={onRemove}><Trash2 size={14} />Remove</button>
    </div></div>
    <label htmlFor={id('name')}>Document name<input id={id('name')} list={listId} autoComplete="off" required value={doc.document_name} maxLength={255} placeholder="Start typing, e.g. Aadhaar card" onChange={event => setName(event.target.value)} /></label>
    <label>Document type (optional, e.g. identity, address)<input value={doc.document_type || ''} maxLength={50} onChange={event => onChange({ document_type: event.target.value || null })} /></label>
    <label>Whose document<select value={doc.subject} onChange={event => onChange({ subject: event.target.value as DocumentDefinitionItem['subject'] })}><option value="applicant">The applicant (shared across that person's services)</option><option value="order">This service only (uploaded per service)</option></select></label>
    <label>Requirement<select value={doc.requirement_type} onChange={event => onChange({ requirement_type: event.target.value as DocumentDefinitionItem['requirement_type'] })}>
      <option value="mandatory">Mandatory</option><option value="optional">Optional</option>{doc.requirement_type === 'conditional' && <option value="conditional">Conditional (set earlier)</option>}
    </select></label>
    <label>Applies to<select value={doc.applies_to_variant_ids === null ? 'all' : 'selected'} onChange={event => onChange({
      applies_to_variant_ids: event.target.value === 'all' ? null : (doc.applies_to_variant_ids ?? []),
    })}>
      <option value="all">All variants (common)</option><option value="selected">Customize for selected variants</option>
    </select></label>
    {doc.applies_to_variant_ids !== null && <fieldset>
      <legend>Variants that require this document</legend>
      {!variants.length && <p className="sm-help">Add a variant before assigning this document to specific variants.</p>}
      {variants.map(variant => <label key={variant.id}>
        <input type="checkbox" checked={doc.applies_to_variant_ids?.includes(variant.id) ?? false}
          onChange={event => {
            const selected = new Set(doc.applies_to_variant_ids || []);
            if (event.target.checked) selected.add(variant.id); else selected.delete(variant.id);
            onChange({ applies_to_variant_ids: variants.filter(item => selected.has(item.id)).map(item => item.id) });
          }} />
        {variant.variant_code ? `${variant.variant_code} — ` : ''}{variant.title}{variant.status ? '' : ' (inactive)'}
      </label>)}
    </fieldset>}
    <label>Instructions for the customer<input value={doc.instructions || ''} maxLength={500} onChange={event => onChange({ instructions: event.target.value || null })} /></label>
  </fieldset>;
}

/** Effective Documents Preview: what a customer would be asked for, with sample booking answers. */
function Preview({ serviceId, config, hasDraft }: { serviceId: number; config: DocumentConfig; hasDraft: boolean }) {
  const [source, setSource] = useState<'draft' | 'live'>(hasDraft ? 'draft' : 'live'), [variant, setVariant] = useState<string>(String(config.variants[0]?.id ?? ''));
  const [answers, setAnswers] = useState<Record<string, string>>({}), [result, setResult] = useState<DocumentPreview | null>(null), [error, setError] = useState('');
  const show = async () => { setError(''); try { setResult(await previewDocuments(serviceId, { source, variant_id: variant ? Number(variant) : null, answers })); } catch (err) { setError(workspaceError(err)); } };
  return <div>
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
  </div>;
}
