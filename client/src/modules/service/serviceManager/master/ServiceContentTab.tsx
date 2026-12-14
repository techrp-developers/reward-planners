import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, ErrorState, LoadingState } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import {
  getServiceContent, resetServiceContent, saveServiceContent,
  type ContentLines, type ContentSection, type ContentSource, type ContentValues, type DescriptionContent, type FaqContent,
  type ImportantContent, type IncludedContent, type JourneyContent, type ServiceContent,
} from './masterApi';

type Scope = 'common' | number;
const TITLES: Record<ContentSection, string> = { description: 'Description', included: "What's included", journey: 'How it works', important: 'Important information', faq: 'FAQs' };
const SOURCE_LABEL: Record<ContentSource, string> = { inherited: 'Inherited from Service', custom: 'Custom for This Variant', not_configured: 'Content Not Configured' };
const SOURCE_CLASS: Record<ContentSource, string> = { inherited: 'sc-shared', custom: 'sc-custom', not_configured: 'sc-warn' };
const toText = (lines: string[]) => lines.join('\n');
const toLines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);

/**
 * Service page content: Description, What's included, Required documents, How it works,
 * Important information and FAQs. Common content is written once for the service; each
 * variant uses it per section unless that section is customised for the variant.
 */
export default function ServiceContentTab({ serviceId, initialVariantId, previewOnly = false, onOpenDocuments, onDirty }: { serviceId: number; initialVariantId?: number | null; previewOnly?: boolean; onOpenDocuments: () => void; onDirty?: (dirty: boolean) => void }) {
  const [scope, setScope] = useState<Scope>(initialVariantId ?? 'common');
  // Content refreshes after any confirmed save. A section being edited keeps the snapshot it
  // was opened with, so a refresh never replaces unsaved text; other sections stay live.
  const query = useServiceRead('content', 'detail', signal => getServiceContent(serviceId, signal), { serviceId });
  const [frozen, setFrozen] = useState<Partial<Record<ContentSection, ServiceContent>>>({});
  const anyDirty = Object.keys(frozen).length > 0;
  useEffect(() => { onDirty?.(anyDirty); }, [anyDirty, onDirty]);
  const data = query.data;
  const load = async () => { await query.refetch({ cancelRefetch: false }); };
  if (!data) return query.error ? <ErrorState message={workspaceError(query.error)} retry={() => void load()} /> : <LoadingState />;
  const variant = scope === 'common' ? null : data.variants.find(item => item.id === scope) || null;
  const variantData = variant ? data.by_variant[String(variant.id)] : null;
  const readOnly = !data.schema_ready;
  const sectionState = (view: ServiceContent, section: ContentSection) => {
    const own = variant ? view.by_variant[String(variant.id)] : null;
    return JSON.stringify([view.common.value[section], own?.custom[section], own?.sources[section]]);
  };
  const setSectionDirty = (section: ContentSection, dirty: boolean) => setFrozen(current => {
    if (dirty === section in current) return current;
    const next = { ...current };
    if (dirty) next[section] = data; else delete next[section];
    return next;
  });
  const card = (section: ContentSection) => {
    const view = frozen[section] ?? data;
    const changedElsewhere = view !== data && sectionState(view, section) !== sectionState(data, section);
    return <Fragment key={section}>
      {changedElsewhere && <ConflictNotice message={`${TITLES[section]} has been updated elsewhere. Review the latest version before saving.`}
        onReview={() => { if (window.confirm(`Discard your unsaved ${TITLES[section]} changes and load the latest saved content?`)) setSectionDirty(section, false); }} />}
      <SectionCard key={`${section}-${scope}-${sectionState(view, section)}`}
        section={section} data={view} variantId={variant?.id ?? null} variantName={variant ? variant.title || variant.name : ''} readOnly={readOnly} serviceId={serviceId} reload={load}
        onDirty={dirty => setSectionDirty(section, dirty)} />
    </Fragment>;
  };

  return <section className="sm-panel sc-content">
    {!previewOnly && <>
    <header className="sc-head">
      <div><h2>Service page content</h2><p className="sm-help">Write common content once for the service. Every variant uses it, section by section, unless you customise that section for the variant.</p></div>
      <label className="sc-field sc-scope">Edit Content For
        <select value={String(scope)} onChange={event => {
          if (anyDirty && !window.confirm('Discard unsaved content changes?')) return;
          setFrozen({});
          setScope(event.target.value === 'common' ? 'common' : Number(event.target.value));
        }}>
          <option value="common">Common Content — All Variants</option>
          {data.variants.map(item => <option key={item.id} value={item.id}>{item.title || item.name}{item.status ? '' : ' (inactive)'}</option>)}
        </select>
      </label>
    </header>
    {readOnly && <div className="sm-notice" role="alert">Saving is turned off until database migration 20261212_02_service_common_content.sql is applied. Current content is shown read-only.</div>}
    {!data.variants.length && <div className="sm-notice">This service has no variants yet. Common content saved now is used by every variant you add later.</div>}

    {card('description')}
    {card('included')}
    <DocumentsCard data={data} variantId={variant?.id ?? null} onOpenDocuments={onOpenDocuments} />
    {card('journey')}
    {card('important')}
    {card('faq')}
    </>}

    {variant && variantData && <article className="sc-card sc-preview" aria-label="Customer preview">
      <header><h3>Customer preview — {variant.title || variant.name}</h3><span className="sc-badge">Resolved content</span></header>
      <div className="sc-body">
        {(['description', 'included', 'journey', 'important', 'faq'] as ContentSection[]).map(section => <section key={section} className="sc-preview-block">
          <h4>{TITLES[section]} <small>{SOURCE_LABEL[variantData.sources[section]]}</small></h4>
          <Preview section={section} value={variantData.effective[section]} />
        </section>)}
        <section className="sc-preview-block"><h4>Required documents</h4><DocumentList documents={variantData.documents} /></section>
      </div>
    </article>}
  </section>;
}

function SectionCard({ section, data, variantId, variantName, readOnly, serviceId, reload, onDirty }: {
  section: ContentSection; data: ServiceContent; variantId: number | null; variantName: string; readOnly: boolean; serviceId: number; reload: () => Promise<void>; onDirty: (dirty: boolean) => void;
}) {
  const title = TITLES[section];
  const variantData = variantId == null ? null : data.by_variant[String(variantId)];
  const source = variantData?.sources[section];
  const [mode, setMode] = useState<'common' | 'custom'>(source === 'custom' ? 'custom' : 'common');
  const [message, setMessage] = useState('');
  // Release the snapshot as soon as the server confirms, then load the saved result.
  const save = async (value: ContentValues[ContentSection]) => { await saveServiceContent(serviceId, section, { scope: variantId ?? 'common', value }); onDirty(false); await reload(); };
  const reset = async () => {
    if (!window.confirm(`Reset "${title}" for ${variantName} to the common service content? This variant's custom ${title} will be removed.`)) return;
    try { await resetServiceContent(serviceId, section, variantId as number); onDirty(false); await reload(); } catch (err) { setMessage(workspaceError(err)); }
  };
  const editor = (value: ContentValues[ContentSection], label: string) => <div onChange={() => onDirty(true)} onClick={event => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button && !button.closest('.sc-savebar')) onDirty(true);
  }}><Editor section={section} value={value} onSave={save} saveLabel={label} disabled={readOnly} /></div>;

  if (!variantData) {
    const inheriting = data.variants.filter(v => data.by_variant[String(v.id)]?.sources[section] !== 'custom').length;
    const configured = data.common.configured[section];
    return <Card title={title} badge={<span className={`sc-badge ${configured ? 'sc-shared' : 'sc-warn'}`}>{configured ? 'Common content' : 'Content Not Configured'}</span>}>
      {data.variants.length > 0 && <p className="sm-help">Used by {inheriting} of {data.variants.length} variants{inheriting < data.variants.length ? '; the others have custom content for this section.' : '.'}</p>}
      {section === 'description' && <p className="sm-help">The variant&apos;s short description (shown on the variant card) is edited with the variant and is not repeated here.</p>}
      {editor(data.common.value[section], 'Save common content')}
    </Card>;
  }

  return <Card title={title} badge={<span className={`sc-badge ${SOURCE_CLASS[source as ContentSource]}`}>{SOURCE_LABEL[source as ContentSource]}</span>}>
    <div className="sm-segmented" role="radiogroup" aria-label={`${title} for ${variantName}`}>
      <label><input type="radio" name={`mode-${section}`} checked={mode === 'common'} disabled={readOnly}
        onChange={() => { if (source === 'custom') void reset(); else setMode('common'); }} />Use Common Service Content</label>
      <label><input type="radio" name={`mode-${section}`} checked={mode === 'custom'} disabled={readOnly} onChange={() => setMode('custom')} />Customize for This Variant</label>
    </div>
    {message && <p role="alert" className="sm-error-text">{message}</p>}
    {mode === 'common'
      ? <div className="sc-inherited"><Preview section={section} value={data.common.value[section]} /></div>
      : <>
        <p className="sm-help">{source === 'custom' ? 'Only this variant uses this content; common content changes do not affect it.' : 'Starts from the common content. Saved only for this variant.'} Leave it empty and save to hide this section for this variant.</p>
        {editor(variantData.custom[section] ?? variantData.effective[section], 'Save for this variant')}
        {source === 'custom' && <button type="button" className="sm-btn" disabled={readOnly} onClick={() => void reset()}>Reset to Common Content</button>}
      </>}
  </Card>;
}

function DocumentsCard({ data, variantId, onOpenDocuments }: { data: ServiceContent; variantId: number | null; onOpenDocuments: () => void }) {
  const variantData = variantId == null ? null : data.by_variant[String(variantId)];
  return <Card title="Required documents" badge={<span className="sc-badge">Managed in Documents</span>}>
    <p className="sm-help">Documents, their variant scope, conditions and mandatory rules are managed and published in the Documents tab. Content settings here never change them.</p>
    {variantData ? <DocumentList documents={variantData.documents} />
      : data.variants.map(v => <p key={v.id} className="sc-doc-summary"><strong>{v.title || v.name}</strong>: {data.by_variant[String(v.id)]?.documents.length ?? 0} document(s)</p>)}
    <button type="button" className="sm-btn" onClick={onOpenDocuments}>Open Documents</button>
  </Card>;
}

function DocumentList({ documents }: { documents: ServiceContent['by_variant'][string]['documents'] }) {
  if (!documents.length) return <p className="sm-help">No documents are requested for this variant.</p>;
  return <ul className="sc-docs">{documents.map(doc => <li key={doc.document_key}>{doc.document_name} <small>{doc.requirement_type === 'conditional' ? 'Depends on booking details' : doc.requirement === 'mandatory' ? 'Mandatory' : 'Optional'}</small></li>)}</ul>;
}

/** Read-only rendering of one section, as the customer sees it. */
function Preview({ section, value }: { section: ContentSection; value: ContentValues[ContentSection] }) {
  const none = <p className="sm-help">Not shown — no content.</p>;
  if (section === 'description') { const text = (value as DescriptionContent).text; return text.trim() ? <p className="sc-pre">{text}</p> : none; }
  if (section === 'included') {
    const v = value as IncludedContent;
    return v.features.length || v.details.length ? <>{v.features.length > 0 && <ul>{v.features.map((item, i) => <li key={i}>{item}</li>)}</ul>}{v.details.length > 0 && <ul className="sc-muted">{v.details.map((item, i) => <li key={i}>{item}</li>)}</ul>}</> : none;
  }
  if (section === 'journey') {
    const v = value as JourneyContent;
    return v.steps.length ? <>{v.title && <strong>{v.title}</strong>}<ol>{v.steps.map((step, i) => <li key={i}><strong>{step.title}</strong>{step.text ? ` — ${step.text}` : ''}</li>)}</ol></> : none;
  }
  if (section === 'faq') {
    const v = value as FaqContent;
    return v.items.length ? <dl>{v.items.map((item, i) => <div key={i}><dt>{item.question}</dt><dd>{item.answer}</dd></div>)}</dl> : none;
  }
  const v = value as ImportantContent;
  const blocks = [...(v.when_required ? [v.when_required] : []), ...v.paragraphs];
  return blocks.length ? <>{blocks.map((block, i) => <div key={i}><strong>{block.title}</strong><ul>{block.lines.map((line, n) => <li key={n}>{line}</li>)}</ul></div>)}</> : none;
}

function Editor({ section, value, onSave, saveLabel, disabled }: { section: ContentSection; value: ContentValues[ContentSection]; onSave: (value: ContentValues[ContentSection]) => Promise<void>; saveLabel: string; disabled: boolean }) {
  const props = { onSave, saveLabel, disabled };
  if (section === 'description') return <DescriptionEditor value={value as DescriptionContent} {...props} />;
  if (section === 'included') return <IncludedEditor value={value as IncludedContent} {...props} />;
  if (section === 'journey') return <JourneyEditor value={value as JourneyContent} {...props} />;
  if (section === 'important') return <ImportantEditor value={value as ImportantContent} {...props} />;
  return <FaqEditor value={value as FaqContent} {...props} />;
}

type EditorProps<T> = { value: T; onSave: (value: T) => Promise<void>; saveLabel: string; disabled: boolean };

function Card({ title, badge, children }: { title: string; badge?: ReactNode; children: ReactNode }) {
  return <article className="sc-card"><header><h3>{title}</h3>{badge}</header><div className="sc-body">{children}</div></article>;
}

/** Save button with its own busy/result state. */
function SaveBar({ work, label, disabled }: { work: () => Promise<void>; label: string; disabled: boolean }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [failed, setFailed] = useState(false);
  const run = async () => { setBusy(true); setMessage(''); setFailed(false); try { await work(); setMessage('Saved'); } catch (err) { setFailed(true); setMessage(workspaceError(err)); } finally { setBusy(false); } };
  return <footer className="sc-savebar">
    {message && <span role="status" className={failed ? 'sm-error-text' : 'sc-saved'}>{message}</span>}
    <button type="button" className="sm-btn sm-primary" disabled={busy || disabled} onClick={() => void run()}>{busy ? 'Saving…' : label}</button>
  </footer>;
}

function DescriptionEditor({ value, onSave, saveLabel, disabled }: EditorProps<DescriptionContent>) {
  const [text, setText] = useState(value.text);
  return <>
    <label className="sc-field">Description shown on the service page<textarea rows={5} maxLength={20000} value={text} onChange={event => setText(event.target.value)} /></label>
    <SaveBar work={() => onSave({ text })} label={saveLabel} disabled={disabled} />
  </>;
}

function IncludedEditor({ value, onSave, saveLabel, disabled }: EditorProps<IncludedContent>) {
  const [features, setFeatures] = useState(toText(value.features)), [details, setDetails] = useState(toText(value.details));
  return <>
    <div className="sc-grid">
      <label className="sc-field">Included items <small>One per line</small><textarea rows={6} value={features} onChange={event => setFeatures(event.target.value)} /></label>
      <label className="sc-field">Service details <small>One per line</small><textarea rows={6} value={details} onChange={event => setDetails(event.target.value)} /></label>
    </div>
    <SaveBar work={() => onSave({ features: toLines(features), details: toLines(details) })} label={saveLabel} disabled={disabled} />
  </>;
}

function JourneyEditor({ value, onSave, saveLabel, disabled }: EditorProps<JourneyContent>) {
  const [title, setTitle] = useState(value.title), [steps, setSteps] = useState(value.steps);
  const update = (index: number, patch: Partial<JourneyContent['steps'][number]>) => setSteps(steps.map((step, i) => i === index ? { ...step, ...patch } : step));
  const move = (index: number, delta: number) => { const next = [...steps]; const [item] = next.splice(index, 1); next.splice(index + delta, 0, item); setSteps(next); };
  return <>
    <label className="sc-field">Heading<input value={title} maxLength={255} onChange={event => setTitle(event.target.value)} /></label>
    <ol className="sc-rows">{steps.map((step, i) => <li key={i} className="sc-row">
      <span className="sc-step">{i + 1}</span>
      <div className="sc-row-fields"><input aria-label={`Step ${i + 1} title`} value={step.title} maxLength={255} placeholder="Step title" onChange={event => update(i, { title: event.target.value })} /><textarea aria-label={`Step ${i + 1} description`} rows={2} value={step.text} maxLength={1000} placeholder="What happens in this step" onChange={event => update(i, { text: event.target.value })} /></div>
      <RowTools index={i} total={steps.length} onMove={delta => move(i, delta)} onRemove={() => setSteps(steps.filter((_, n) => n !== i))} label={`step ${i + 1}`} />
    </li>)}</ol>
    <button type="button" className="sm-btn" onClick={() => setSteps([...steps, { title: '', text: '' }])}><Plus size={15} />Add step</button>
    <SaveBar work={() => onSave({ title, steps })} label={saveLabel} disabled={disabled} />
  </>;
}

function ImportantEditor({ value, onSave, saveLabel, disabled }: EditorProps<ImportantContent>) {
  const [whenTitle, setWhenTitle] = useState(value.when_required?.title || ''), [whenLines, setWhenLines] = useState(toText(value.when_required?.lines || []));
  const [blocks, setBlocks] = useState(value.paragraphs.map(block => ({ title: block.title, text: toText(block.lines) })));
  const work = () => onSave({
    when_required: toLines(whenLines).length ? { title: whenTitle, lines: toLines(whenLines) } : null,
    paragraphs: blocks.map((block): ContentLines => ({ title: block.title, lines: toLines(block.text) })).filter(block => block.lines.length),
  });
  return <>
    <p className="sm-help">State only facts the service team can stand behind; no guarantees or statistics without approval.</p>
    <div className="sc-grid">
      <label className="sc-field">&quot;When is it required?&quot; heading<input value={whenTitle} maxLength={255} onChange={event => setWhenTitle(event.target.value)} /></label>
      <label className="sc-field">Situations <small>One per line</small><textarea rows={4} value={whenLines} onChange={event => setWhenLines(event.target.value)} /></label>
    </div>
    <ol className="sc-rows">{blocks.map((block, i) => <li key={i} className="sc-row">
      <div className="sc-row-fields"><input aria-label={`Block ${i + 1} heading`} value={block.title} maxLength={255} placeholder="Heading, e.g. Before you start" onChange={event => setBlocks(blocks.map((item, n) => n === i ? { ...item, title: event.target.value } : item))} /><textarea aria-label={`Block ${i + 1} text`} rows={2} value={block.text} placeholder="One point per line" onChange={event => setBlocks(blocks.map((item, n) => n === i ? { ...item, text: event.target.value } : item))} /></div>
      <RowTools index={i} total={blocks.length} onRemove={() => setBlocks(blocks.filter((_, n) => n !== i))} label={`block ${i + 1}`} />
    </li>)}</ol>
    <div className="sm-actions">
      <button type="button" className="sm-btn" disabled={disabled} onClick={() => setBlocks([...blocks, { title: '', text: '' }])}><Plus size={15} />Add information block</button>
      <button type="button" className="sm-btn" disabled={disabled || blocks.some(block => /^what['’]s new$/i.test(block.title.trim()))}
        onClick={() => setBlocks([...blocks, { title: 'What’s New', text: '' }])}><Plus size={15} />Add What’s New</button>
    </div>
    <SaveBar work={work} label={saveLabel} disabled={disabled} />
  </>;
}

function FaqEditor({ value, onSave, saveLabel, disabled }: EditorProps<FaqContent>) {
  const [heading, setHeading] = useState(value.title), [rows, setRows] = useState(value.items);
  const move = (index: number, delta: number) => { const next = [...rows]; const [item] = next.splice(index, 1); next.splice(index + delta, 0, item); setRows(next); };
  return <>
    <label className="sc-field">Heading<input value={heading} maxLength={255} onChange={event => setHeading(event.target.value)} /></label>
    <ol className="sc-rows">{rows.map((row, i) => <li key={i} className="sc-row">
      <span className="sc-step">Q</span>
      <div className="sc-row-fields"><input aria-label={`Question ${i + 1}`} value={row.question} maxLength={500} placeholder="Question" onChange={event => setRows(rows.map((item, n) => n === i ? { ...item, question: event.target.value } : item))} /><textarea aria-label={`Answer ${i + 1}`} rows={2} value={row.answer} maxLength={3000} placeholder="Answer" onChange={event => setRows(rows.map((item, n) => n === i ? { ...item, answer: event.target.value } : item))} /></div>
      <RowTools index={i} total={rows.length} onMove={delta => move(i, delta)} onRemove={() => setRows(rows.filter((_, n) => n !== i))} label={`question ${i + 1}`} />
    </li>)}</ol>
    <button type="button" className="sm-btn" onClick={() => setRows([...rows, { question: '', answer: '' }])}><Plus size={15} />Add question</button>
    <SaveBar work={() => onSave({ title: heading, items: rows })} label={saveLabel} disabled={disabled} />
  </>;
}

function RowTools({ index, total, onMove, onRemove, label }: { index: number; total: number; onMove?: (delta: number) => void; onRemove: () => void; label: string }) {
  return <div className="sc-tools">
    {onMove && <><button type="button" className="sm-icon-btn" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} /></button>
    <button type="button" className="sm-icon-btn" aria-label={`Move ${label} down`} disabled={index === total - 1} onClick={() => onMove(1)}><ArrowDown size={14} /></button></>}
    <button type="button" className="sm-icon-btn" aria-label={`Delete ${label}`} onClick={onRemove}><Trash2 size={14} /></button>
  </div>;
}
