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
  const [customVariantIds, setCustomVariantIds] = useState<number[]>([]), [scope, setScope] = useState<'common' | number>('common');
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
    setConfig(data);
    const definition = data.draft?.definition || data.live;
    setWorking(structuredClone(definition.documents));
    setCustomVariantIds([...(definition.custom_variant_ids || [])]);
    setDirty(false);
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
  const variantIds = config.variants.map(variant => variant.id);
  const selectedVariant = config.variants.find(variant => variant.id === scope);
  const sharedDocument = (doc: DocumentDefinitionItem, customIds = customVariantIds) => {
    if (doc.applies_to_variant_ids === null) return true;
    const commonIds = variantIds.filter(id => !customIds.includes(id));
    return commonIds.length > 0 && commonIds.every(id => doc.applies_to_variant_ids?.includes(id));
  };
  const commonDocuments = working.filter(doc => sharedDocument(doc));
  const customDocuments = selectedVariant && customVariantIds.includes(selectedVariant.id)
    ? working.filter(doc => !sharedDocument(doc) && doc.applies_to_variant_ids?.includes(selectedVariant.id))
    : [];
  const edit = (next: DocumentDefinitionItem[], nextCustomIds = customVariantIds) => {
    setWorking(next); setCustomVariantIds(nextCustomIds); setDirty(true); setNotice('');
  };
  const editOne = (index: number, patch: Partial<DocumentDefinitionItem>) =>
    edit(working.map((item, i) => i === index ? { ...item, ...patch } : item));
  const setVariantDocument = (doc: DocumentDefinitionItem, variantId: number, include: boolean) => {
    const currentIds = doc.applies_to_variant_ids === null ? variantIds : doc.applies_to_variant_ids;
    const nextIds = new Set(currentIds);
    if (include) nextIds.add(variantId); else nextIds.delete(variantId);
    const appliesTo = variantIds.filter(id => nextIds.has(id));
    const index = working.indexOf(doc);
    if (!appliesTo.length) edit(working.filter((_, i) => i !== index));
    else editOne(index, { applies_to_variant_ids: appliesTo });
  };
  const beginCustom = (variantId: number) => {
    const nextCustomIds = [...new Set([...customVariantIds, variantId])];
    edit(working.map(doc => doc.applies_to_variant_ids === null
      ? { ...doc, applies_to_variant_ids: [...variantIds] }
      : doc), nextCustomIds);
  };
  const useCommon = (variantId: number) => {
    const nextCustomIds = customVariantIds.filter(id => id !== variantId);
    const updated = working.flatMap(doc => {
      if (sharedDocument(doc)) {
        const ids = doc.applies_to_variant_ids === null ? variantIds : [...new Set([...doc.applies_to_variant_ids, variantId])];
        return [{ ...doc, applies_to_variant_ids: nextCustomIds.length || ids.length !== variantIds.length ? ids : null }];
      }
      if (!doc.applies_to_variant_ids?.includes(variantId)) return [doc];
      const ids = doc.applies_to_variant_ids.filter(id => id !== variantId);
      return ids.length ? [{ ...doc, applies_to_variant_ids: ids }] : [];
    });
    edit(updated, nextCustomIds);
  };
  const removeDocument = (index: number) => {
    const doc = working[index];
    if (selectedVariant && customVariantIds.includes(selectedVariant.id) && !sharedDocument(doc)) {
      setVariantDocument(doc, selectedVariant.id, false);
    } else edit(working.filter((_, i) => i !== index));
  };
  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setNotice('');
    try { await work(); setDirty(false); setText(''); await load(); setNotice(success); }
    catch (err) { const data = errorList(err); setMessages({ errors: data?.errors || [workspaceError(err)], warnings: data?.warnings || [] }); }
    finally { setBusy(false); }
  };
  const definition = () => ({ documents: withKeys(working), custom_variant_ids: customVariantIds });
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
      <label>Edit Required Documents For<select value={String(scope)} onChange={event => {
        if (dirty && !window.confirm('Discard unsaved document changes?')) return;
        if (dirty) apply(config);
        setScope(event.target.value === 'common' ? 'common' : Number(event.target.value));
      }}>
        <option value="common">Common Documents — All Variants</option>
        {config.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.title}{variant.status ? '' : ' (inactive)'}</option>)}
      </select></label>

      {selectedVariant && <div className="sm-segmented" role="radiogroup" aria-label={`Required documents for ${selectedVariant.title}`}>
        <label><input type="radio" checked={!customVariantIds.includes(selectedVariant.id)} onChange={() => useCommon(selectedVariant.id)} />Use Common Documents</label>
        <label><input type="radio" checked={customVariantIds.includes(selectedVariant.id)} onChange={() => beginCustom(selectedVariant.id)} />Customize for This Variant</label>
      </div>}

      {selectedVariant && !customVariantIds.includes(selectedVariant.id)
        ? <p className="sm-help">{selectedVariant.title} uses the common required documents shown when “Common Documents — All Variants” is selected.</p>
        : selectedVariant
          ? <p className="sm-help">This variant has its own list, replacing the common documents. Common documents start selected; add or remove items for this variant.</p>
          : <p className="sm-help">Common documents are shared by variants that use the common document list.</p>}

      {scope === 'common' && commonDocuments.map(doc => {
        const index = working.indexOf(doc);
        return <DocumentEditor key={doc.document_key || index} doc={doc} index={index} last={index === working.length - 1} listId={listId}
          locked={Boolean(doc.document_key) && savedKeys.has(doc.document_key)} suggestions={suggestions}
          onChange={patch => editOne(index, patch)}
          onMove={step => { const list = [...working]; const [item] = list.splice(index, 1); list.splice(index + step, 0, item); edit(list.map((d, i) => ({ ...d, sort_order: i + 1 }))); }}
          onRemove={() => removeDocument(index)} />;
      })}
      {selectedVariant && !customVariantIds.includes(selectedVariant.id) && <div className="sm-notice">
        <strong>{selectedVariant.title} uses common documents</strong>
        {commonDocuments.length
          ? <ul>{commonDocuments.map(doc => <li key={`inherited-${doc.document_key}`}>{doc.document_name} · {doc.requirement_type}</li>)}</ul>
          : <p>No common documents are configured.</p>}
      </div>}
      {selectedVariant && customVariantIds.includes(selectedVariant.id) && <>
        {commonDocuments.map(doc => <label className="sm-checkbox" key={`common-${doc.document_key}`}>
          <input type="checkbox" checked={doc.applies_to_variant_ids?.includes(selectedVariant.id) ?? true}
            onChange={event => setVariantDocument(doc, selectedVariant.id, event.target.checked)} />
          Include common document: {doc.document_name}
        </label>)}
        {customDocuments.map(doc => {
          const index = working.indexOf(doc);
          return <DocumentEditor key={doc.document_key || index} doc={doc} index={index} last={index === working.length - 1} listId={listId}
            locked={Boolean(doc.document_key) && savedKeys.has(doc.document_key)} suggestions={suggestions}
            onChange={patch => editOne(index, patch)}
            onMove={step => { const list = [...working]; const [item] = list.splice(index, 1); list.splice(index + step, 0, item); edit(list.map((d, i) => ({ ...d, sort_order: i + 1 }))); }}
            onRemove={() => removeDocument(index)} />;
        })}
      </>}
      {scope === 'common' && !commonDocuments.length && <EmptyState title="No common documents yet" description="Add the documents shared by variants using common requirements." />}
      {selectedVariant && !customVariantIds.includes(selectedVariant.id) && !commonDocuments.length && <EmptyState title="No common documents yet" description="Choose Customize for This Variant to add variant-specific requirements." />}
      {selectedVariant && customVariantIds.includes(selectedVariant.id) && !commonDocuments.length && !customDocuments.length && <EmptyState title="No documents for this variant" description="Add documents specific to this variant below." />}
      <div className="sm-toolbar">
        {(scope === 'common' || (selectedVariant && customVariantIds.includes(selectedVariant.id))) &&
          <button className="sm-btn" onClick={() => edit([...working, { ...blank(working.length), applies_to_variant_ids: scope === 'common' ? null : [selectedVariant!.id] }])}><Plus size={14} />Add document</button>}
        <div>{dirty && <small>Unsaved changes · </small>}<button className="sm-btn" disabled={busy || !dirty} onClick={() => void save()}>Save draft</button></div>
      </div>
      <div className="sm-form">
        <label>Change note <span className="sm-optional">(optional, shown in history)</span>
          <textarea rows={2} maxLength={500} value={text} placeholder="e.g. Added Aadhaar for applicants above 18" onChange={event => setText(event.target.value)} /></label>
        <footer>
          {draft && <button className="sm-btn" disabled={busy} onClick={() => { if (window.confirm('Discard this draft? The live documents stay unchanged.')) void discard(); }}><Trash2 size={14} />Discard draft</button>}
          <button className="sm-btn sm-primary" disabled={busy || (!dirty && !draft) || (messages.errors.length > 0 && !dirty)} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish documents'}</button>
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

function DocumentEditor({ doc, index, last, listId, locked, suggestions, onChange, onMove, onRemove }: {
  doc: DocumentDefinitionItem; index: number; last: boolean; listId: string; locked: boolean; suggestions: DocumentSuggestion[];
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
