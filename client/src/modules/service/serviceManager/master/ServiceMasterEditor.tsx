import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import axios from 'axios';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Calculator, RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { assetUrl, inr, workspaceApi, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, Drawer, EmptyState, ErrorState, LoadingState, PageHeader, RefreshStatus, StatusBadge } from '../shared/WorkspaceUI';
import { useServiceRead, useServiceSnapshot } from '../shared/serviceRefresh';
import { PublicationDialog } from './ServiceMasterPage';
import BookingFormTab from './BookingFormTab';
import DocumentsTab from './DocumentsTab';
import ServiceContentTab from './ServiceContentTab';
import { feeLabel, getMasterService, getRewardRuleCapability, getServiceContent, masterApi, masterCategories, modeLabel, previewPricing, type EnquiryField, type MasterRow, type PricingMode, type PreviewResult, type PriceDisplay, type PricingSteps, type Quote, type RewardRuleCapability, type ServiceContent, type ServiceDetail, type Variant } from './masterApi';

const sections = ['basic', 'variants', 'pricing', 'information', 'documents', 'booking', 'preview'] as const;
type Section = typeof sections[number];
const sectionLabel: Record<Section, string> = { basic: 'Basic information', variants: 'Variants', pricing: 'Pricing, GST & rewards', information: 'Service page content', documents: 'Required documents', booking: 'Booking / Enquiry form', preview: 'Preview & publication' };
type Category = { id: number; name: string; service_scope: string | null };
/** Changes whenever any record the editor saves with an optimistic version changes. */
const detailSignature = (detail?: ServiceDetail | null) => detail ? [detail.service.version, detail.enquiry_version, ...detail.variants.map(variant => `${variant.id}:${variant.version}`)].join('|') : '';

export default function ServiceMasterEditor() {
  const { serviceId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const creating = !serviceId;
  const id = Number(serviceId) || 0;
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false), [revision, setRevision] = useState(0);
  // The detail refreshes after every confirmed save (here, in another tab or by another
  // manager). While a form is dirty the editor keeps the snapshot it was opened with, so
  // entered values and the optimistic version sent on save never change underneath it.
  const detail = useServiceRead('service', 'detail', signal => getMasterService(id, signal), { serviceId: id, enabled: !creating });
  const data = useServiceSnapshot(detail.data, dirty) ?? null;
  const changedElsewhere = dirty && Boolean(detail.data) && detailSignature(detail.data) !== detailSignature(data);
  const error = !data && detail.error ? workspaceError(detail.error) : '';
  const load = () => detail.refetch({ cancelRefetch: false });
  const categoryQuery = useServiceRead('categories', 'master', masterCategories);
  const categories: Category[] = categoryQuery.data || [];
  const categoryError = categoryQuery.error && !categoryQuery.data ? workspaceError(categoryQuery.error) : '';
  const requested = params.get('section');
  const section = !creating && sections.includes(requested as Section) ? requested as Section : !creating && requested === 'enquiry' ? 'booking' : 'basic';
  const variantId = Number(params.get('variant_id')) || null;
  const setSection = (next: Section, id: number | null = variantId, form?: 'booking' | 'enquiry') => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    setDirty(false);
    setParams({ section: next, ...(id ? { variant_id: String(id) } : {}), ...(form ? { form } : {}) });
  };
  const [publication, setPublication] = useState<'publish' | 'unpublish' | 'archive' | 'discard-staged' | null>(null);
  const capability = useServiceRead('pricing', 'reward-capability', () => getRewardRuleCapability(), { staleTime: 60_000 });
  const rewardCapability: RewardRuleCapability | null = capability.data ?? null;
  const capabilityError = capability.error && !capability.data ? workspaceError(capability.error) : '';
  const reviewLatest = () => {
    if (!window.confirm('Discard your unsaved changes and load the latest saved version?')) return;
    setDirty(false); setNotice(''); setRevision(value => value + 1);
  };
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const confirmLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link && !window.confirm('Discard unsaved changes?')) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', confirmLink, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', confirmLink, true); };
  }, [dirty]);
  if (creating) return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Add service" description="Save the basic information as a draft to add variants, pricing and customer content."><Link className="sm-btn" to="/service/master">All services</Link></PageHeader>
    {categoryError && <ErrorState message={categoryError} />}
    <BasicForm categories={categories} categoryId={Number(params.get('category_id')) || undefined} onDirty={setDirty}
      onSaved={id => { setDirty(false); navigate(`/service/master/${id}?section=variants`, { replace: true }); }} />
  </div>;
  if (error) return <div className="sm-workspace"><ErrorState message={error} retry={() => void load()} /></div>;
  if (!data || String(data.service.id) !== serviceId) return <div className="sm-workspace"><LoadingState /></div>;
  const { service } = data;
  const selected = data.variants.find(variant => variant.id === variantId) || data.variants[0];
  const enquiryOnly = (selected?.pricing.pricing_mode ?? service.pricing_mode) === 'enquiry_only';
  const offerBothForms = !enquiryOnly && Number(service.show_enquiry) === 1;
  const showEnquiry = enquiryOnly || (offerBothForms && (params.get('form') === 'enquiry' || requested === 'enquiry'));
  // Confirmed saves invalidate the affected reads centrally (see ServiceRefreshScope).
  const saved = (message: string) => { setDirty(false); setNotice(message); };
  const staged = data.variants.reduce((total, variant) => total + variant.staged.length, 0);
  const rowFor = { service_id: service.id, service_name: service.name, publication_status: service.publication_status } as MasterRow;

  return <div className="sm-workspace">
    <PageHeader eyebrow={`Service Master · ${service.service_code || data.variants.map(v => v.variant_code).filter(Boolean).join(', ') || 'No code'}`} title={service.name} description={`${service.category_name || 'Uncategorised'} · ${data.order_count} historical orders · pricing version ${data.variants.map(v => v.pricing_version).join('/')}`}>
      <Link className="sm-btn" to="/service/master"><ArrowLeft size={15} />All services</Link>
      <button className="sm-btn" onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) { if (dirty) { setDirty(false); setRevision(value => value + 1); } void load(); } }}><RefreshCw size={15} className={detail.isFetching ? 'sm-spin' : ''} />Refresh</button>
    </PageHeader>
    <RefreshStatus fetching={detail.isFetching} updatedAt={detail.dataUpdatedAt} error={detail.isRefetchError} retry={() => void load()} />
    {changedElsewhere && <ConflictNotice message="This service has been updated elsewhere. Review the latest version before saving." onReview={reviewLatest} />}
    <div className="sm-notice"><StatusBadge status={service.publication_status} /> {service.needs_classification && <strong> This existing service is not yet classified In-House. Classify it in Classification Review before publishing.</strong>} {staged > 0 && ` ${staged} imported pricing change(s) are staged; customers still see the current price until you publish.`}</div>
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    {capabilityError && <p role="status" className="sm-notice">{capabilityError}</p>}
    <nav className="sm-tabs" aria-label="Service sections">{sections.map(item => <button key={item} className={section === item ? 'sm-tab-active' : ''} onClick={() => setSection(item)}>{sectionLabel[item]}</button>)}</nav>
    <Fragment key={revision}>
    {section === 'basic' && <BasicForm key={service.version} service={service} categories={categories} onDirty={setDirty} onSaved={() => saved('Service details saved.')} />}
    {section === 'variants' && <VariantsPanel data={data} onSaved={saved} openSection={setSection} />}
    {section === 'pricing' && data.variants.some(variant => variant.pricing.pricing_mode !== 'enquiry_only') && <ServiceTaxDefaults key={service.version} service={service} onDirty={setDirty} onSaved={saved} />}
    {(section === 'pricing' || section === 'preview' || section === 'booking') && Boolean(data.variants.length) &&
      <label className="sm-panel sc-field">Variant<select value={selected?.id} onChange={event => setSection(section, Number(event.target.value))}>
        {data.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.title}</option>)}
      </select></label>}
    {section === 'pricing' && (selected ? <VariantPricing key={`${selected.id}:${selected.version}`} service={service} variant={selected} rewardCapability={rewardCapability} onSaved={saved} onDirty={setDirty} /> : <EmptyState title="Add a variant to configure pricing" />)}
    {section === 'information' && <ServiceContentTab key={variantId || 'common'} serviceId={service.id} initialVariantId={variantId} onOpenDocuments={() => setSection('documents')} onDirty={setDirty} />}
    {section === 'booking' && <>
      {offerBothForms && <div className="sm-actions" aria-label="Form configuration">
        <button className="sm-btn" aria-pressed={!showEnquiry} onClick={() => setSection('booking', selected?.id ?? null, 'booking')}>Booking details</button>
        <button className="sm-btn" aria-pressed={showEnquiry} onClick={() => setSection('booking', selected?.id ?? null, 'enquiry')}>Enquiry form</button>
      </div>}
      {showEnquiry
        ? <EnquiryForm key={`${service.id}:${data.enquiry_version}`} data={data} onSaved={saved} onDirty={setDirty} onOpenContent={() => setSection('information', selected?.id ?? null)} />
        : <BookingFormTab serviceId={service.id} onDirty={setDirty} />}
    </>}
    {section === 'documents' && <DocumentsTab serviceId={service.id} onDirty={setDirty} />}
    {section === 'preview' && <>
      {selected && <CustomerPreview key={selected.id} service={service} variant={selected} />}
      <VisibilityForm key={service.version} data={data} onSaved={saved} onDirty={setDirty} />
      <div className="sm-actions">
        {service.publication_status === 'published' && <button className="sm-btn" onClick={() => setPublication('unpublish')}>Unpublish</button>}
        {service.publication_status !== 'archived' && <button className="sm-btn" onClick={() => setPublication('archive')}>Archive service</button>}
        {staged > 0 && <button className="sm-btn" onClick={() => setPublication('discard-staged')}>Discard staged changes</button>}
        <button className="sm-btn sm-primary" onClick={() => setPublication('publish')}>{service.publication_status === 'published' ? 'Review and publish changes' : 'Publish service'}</button>
      </div>
    </>}
    </Fragment>
    <div className="sm-actions">
      {section !== 'basic' && <button className="sm-btn" onClick={() => setSection(sections[sections.indexOf(section) - 1])}>Previous section</button>}
      {section !== 'preview' && <button className="sm-btn" onClick={() => setSection(sections[sections.indexOf(section) + 1])}>Next section</button>}
    </div>
    {publication && <PublicationDialog action={{ row: rowFor, action: publication }} inactiveVariants={data.variants.filter(variant => !Number(variant.status))} onClose={() => setPublication(null)} onDone={message => { setPublication(null); saved(message); }} />}
  </div>;
}

async function patchService(id: number, version: string, body: Record<string, unknown>) { await api.patch(`${masterApi}/services/${id}`, { ...body, version }); }

function BasicForm({ service, categories, categoryId, onSaved, onDirty }: { service?: ServiceDetail['service']; categories: Category[]; categoryId?: number; onSaved: (id: number) => void; onDirty: (dirty: boolean) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const body = new FormData(event.currentTarget);
    body.set('workspace', 'service_master');
    if (body.get('pricing_mode') === service?.pricing_mode) body.delete('pricing_mode');
    body.set('confirm_live_change', String(body.get('confirm_live_change') === 'on'));
    try {
      if (service) {
        body.set('version', service.version);
        await api.patch(`${workspaceApi}/catalog/services/${service.id}`, body);
        onSaved(service.id);
      } else {
        const { data } = await api.post<{ data: { id: number } }>(`${workspaceApi}/catalog/services`, body);
        onSaved(data.data.id);
      }
    } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" onChange={() => onDirty(true)} onSubmit={event => void submit(event)}>
    <fieldset><legend>General information</legend>
      <label>Service name<input name="name" required maxLength={255} defaultValue={service?.name} /></label>
      <label>Service code<input name="service_code" maxLength={20} pattern="[A-Za-z]{2}[0-9]{3,5}" defaultValue={service?.service_code || ''} /></label>
      <label>Category<select name="category_id" required key={categories.length} defaultValue={service?.category_id || categoryId || ''}><option value="">Select category</option>{categories.filter(c => c.service_scope === 'in_house').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Sub-category<input name="sub_category" maxLength={150} defaultValue={service?.sub_category || ''} /></label>
      {service?.service_image && <img className="sm-image-preview" src={assetUrl(service.service_image)} alt="Current service image" />}
      <label>Service image<input name="image" type="file" accept="image/png,image/jpeg,image/webp" /></label>
    </fieldset>
    <fieldset><legend>Service settings</legend>
      <label>Default pricing mode<select name="pricing_mode" defaultValue={service?.pricing_mode || 'legacy'}><option value="legacy">Legacy</option><option value="fixed_price">Fixed Price</option><option value="enquiry_only">Enquiry Only</option></select></label>
      <label>Estimated processing days<input name="estimated_days" type="number" min="0" max="3650" defaultValue={service?.estimated_days ?? ''} /></label>
      <label>Featured<select name="is_featured" defaultValue={service?.is_featured || 0}><option value="0">No</option><option value="1">Yes</option></select></label>
    </fieldset>
    <details className="sm-collapsible"><summary>Provider &amp; delivery <small>Optional</small></summary><fieldset><legend>Provider &amp; delivery</legend>
      <label>Provider type<input name="provider_type" maxLength={150} defaultValue={service?.provider_type || ''} /></label>
      <label>Provider name<input name="provider_name" maxLength={150} defaultValue={service?.provider_name || ''} /></label>
      <label>Customer segment<select name="customer_segment" defaultValue={service?.customer_segment || ''}><option value="">Not set</option><option value="individual">Individual</option><option value="business">Business</option><option value="both">Both</option></select></label>
      <label>Fee basis<input name="fee_basis" maxLength={100} defaultValue={service?.fee_basis || ''} /></label>
      <label>Completion time shown to customers<input name="tat_text" maxLength={255} defaultValue={service?.tat_text || ''} /></label>
    </fieldset></details>
    {service?.publication_status === 'published' && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />I confirm any pricing-mode change applies to customers immediately.</label>}
    <input type="hidden" name="reason" value={service ? 'Updated from Service Master' : 'Created draft from Service Master'} />
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving || !categories.length}>{saving ? 'Saving…' : service ? 'Save changes' : 'Save draft'}</button></footer>
  </form></section>;
}

function VariantsPanel({ data, onSaved, openSection }: { data: ServiceDetail; onSaved: (message: string) => void; openSection: (section: Section, id: number) => void }) {
  const [editor, setEditor] = useState<Variant | 'new' | null>(null);
  const serviceId = data.service.id;
  const contentQuery = useServiceRead('content', 'detail', signal => getServiceContent(serviceId, signal), { serviceId, enabled: data.variants.length > 0 });
  const content: ServiceContent['by_variant'] | null = contentQuery.data?.by_variant ?? null;
  const contentLabel = (id: number) => {
    const sources = content?.[id]?.sources;
    if (!sources) return 'Open content';
    const values = Object.values(sources);
    const custom = values.filter(value => value === 'custom').length;
    if (custom) return `${custom} custom section${custom > 1 ? 's' : ''}`;
    if (values.includes('inherited')) return 'Uses common content';
    return 'Content pending';
  };
  return <section className="sm-panel">
    <div className="sm-toolbar"><h2>Variants</h2><button className="sm-btn sm-primary" onClick={() => setEditor('new')}>Add variant</button></div>
    {data.variants.length ? <div className="sm-table-wrap"><table className="sm-table">
      <thead><tr><th>Variant</th><th className="sm-num">Pricing</th><th>Rewards configured</th><th>Content</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{data.variants.map(variant => <tr key={variant.id}>
        <td><div className="sm-entity">{variant.image_url && <img src={assetUrl(variant.image_url)} alt="" />}<div><strong>{variant.title}</strong><small>{variant.variant_code || variant.variant_name}</small></div></div></td>
        <td className="sm-num">{variant.pricing.pricing_mode === 'enquiry_only' ? 'Price on Enquiry' : variant.pricing.payable_without_redemption != null ? inr(variant.pricing.payable_without_redemption) : 'Price pending'}<small>{modeLabel[variant.pricing.pricing_mode]}</small></td>
        <td>{[Number(variant.can_earn_reward) ? 'Earn' : '', Number(variant.can_redeem_reward) ? 'Redeem' : ''].filter(Boolean).join(' / ') || 'None'}</td>
        <td><button className="sm-text-btn" onClick={() => openSection('information', variant.id)}>{contentLabel(variant.id)}</button></td>
        <td>{data.service.publication_status === 'published' && Number(variant.status) === 1 ? 'Active' : 'Draft'}</td>
        <td><div className="sm-actions">
          <button className="sm-btn" onClick={() => setEditor(variant)}>Edit</button>
          <button className="sm-btn" onClick={() => openSection('pricing', variant.id)}>Pricing</button>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No variants yet" description="Add a variant to set its price and customize its service page." />}
    {editor && <VariantForm service={data.service} variant={editor === 'new' ? undefined : editor}
      onClose={() => setEditor(null)} onSaved={id => {
        setEditor(null);
        if (editor === 'new') openSection('pricing', id);
        onSaved('Variant saved.');
      }}
      onOpenContent={id => { setEditor(null); openSection('information', id); }} />}
  </section>;
}

function VariantForm({ service, variant, onClose, onSaved, onOpenContent }: { service: ServiceDetail['service']; variant?: Variant; onClose: () => void; onSaved: (id: number) => void; onOpenContent: (id: number) => void }) {
  const [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const body = new FormData(event.currentTarget);
    body.set('workspace', 'service_master');
    body.set('service_id', String(service.id));
    if (!String(body.get('title') || '').trim()) body.set('title', String(body.get('variant_name')));
    body.set('reason', variant ? 'Edited variant in Service Master' : 'Added variant in Service Master');
    try {
      if (variant) {
        body.set('version', variant.version);
        await api.patch(`${workspaceApi}/catalog/variants/${variant.id}`, body);
        onSaved(variant.id);
      } else {
        const { data } = await api.post<{ data: { id: number } }>(`${workspaceApi}/catalog/variants`, body);
        onSaved(data.data.id);
      }
    } catch (err) { setError(workspaceError(err)); }
    finally { setSaving(false); }
  };
  return <Drawer title={variant ? 'Edit variant' : 'Add variant'} onClose={onClose} dirty={dirty && !saving}>
    <form className="sm-form" onChange={() => setDirty(true)} onSubmit={event => void submit(event)}>
      <label>Variant name<input name="variant_name" required maxLength={255} defaultValue={variant?.variant_name} /></label>
      <label>Customer-facing title <small>Optional. Uses the variant name when blank.</small><input name="title" maxLength={255} defaultValue={variant?.title !== variant?.variant_name ? variant?.title : ''} /></label>
      <label>Variant code<input name="variant_code" maxLength={20} pattern="[A-Za-z]{2}[0-9]{3,5}" defaultValue={variant?.variant_code || ''} /></label>
      <label>Short description<textarea name="short_description" rows={3} maxLength={5000} defaultValue={variant?.short_description || ''} /></label>
      {variant?.image_url && <img className="sm-image-preview" src={assetUrl(variant.image_url)} alt="Current variant image" />}
      <label>Variant image<input type="file" name="image" accept="image/png,image/jpeg,image/webp" /></label>
      {service.service_image && <label className="sm-checkbox"><input type="checkbox" name="use_service_image" value="1" />Use service image when no file is selected</label>}
      {variant && Boolean(variant.status) && <label>Availability<select name="status" defaultValue={variant.status}><option value="1">{service.publication_status === 'published' ? 'Active' : 'Include when service is published'}</option><option value="0">Hidden</option></select></label>}
      {!variant && <p className="sm-help">The variant inherits common content. Configure pricing and any content overrides after saving.</p>}
      {error && <ErrorState title="Variant could not be saved" message={error} />}
      <footer>
        {variant && <button type="button" className="sm-btn" onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) onOpenContent(variant.id); }}>Edit variant content</button>}
        <button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : variant ? 'Save changes' : 'Save and set pricing'}</button>
      </footer>
    </form>
  </Drawer>;
}

type EditableEnquiryField = Omit<EnquiryField, 'id' | 'options'> & { id?: number; key: string; originalOptions?: string | null; optionsText: string };
function enquiryChoices(options: string | null) {
  try { const choices: unknown = JSON.parse(options || '[]'); return Array.isArray(choices) && choices.every(choice => typeof choice === 'string') ? choices.join('\n') : ''; }
  catch { return ''; }
}
function EnquiryForm({ data, onSaved, onDirty, onOpenContent }: { data: ServiceDetail; onSaved: (message: string) => void; onDirty: (dirty: boolean) => void; onOpenContent: () => void }) {
  const [fields, setFields] = useState<EditableEnquiryField[]>(() => data.enquiry_fields.map(({ options, ...field }) => ({ ...field, key: String(field.id), originalOptions: options, optionsText: enquiryChoices(options) })));
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const edit = (key: string, patch: Partial<EditableEnquiryField>) => { setFields(current => current.map(field => field.key === key ? { ...field, ...patch } : field)); onDirty(true); };
  const addField = () => {
    const key = crypto.randomUUID();
    setFields(current => [...current, { key, label: '', field_name: `question_${key.replaceAll('-', '')}`, field_type: 'text', optionsText: '', is_required: 0 }]);
    onDirty(true);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await api.put(`${masterApi}/services/${data.service.id}/enquiry-form`, { version: data.enquiry_version,
        fields: fields.map(({ id, label, field_name, field_type, is_required, optionsText, originalOptions }) => ({
          id, label, field_name, field_type, is_required: Number(Boolean(is_required)),
          options_text: originalOptions && optionsText === enquiryChoices(originalOptions) ? originalOptions : optionsText,
        })) });
      onSaved('Enquiry form saved.');
    } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" onSubmit={event => void submit(event)}>
    <h2>Enquiry form</h2><p className="sm-help">These additional fields apply to the whole service. Customer name, mobile, email and city are collected automatically.</p>
    <button type="button" className="sm-text-btn" onClick={onOpenContent}>Edit customer instructions in Service page content</button>
    {fields.map((field, index) => <fieldset key={field.key}><legend>Field {index + 1}</legend>
      <label>Label<input required maxLength={255} value={field.label} onChange={event => edit(field.key, { label: event.target.value })} /></label>
      <details><summary>Field key</summary><label>Field key<input required maxLength={255} pattern="[A-Za-z][A-Za-z0-9_]*" value={field.field_name} onChange={event => edit(field.key, { field_name: event.target.value })} /></label></details>
      <label>Type<select value={field.field_type} onChange={event => edit(field.key, { field_type: event.target.value })}><option value="text">Short text</option><option value="number">Number</option><option value="textarea">Long text</option><option value="select">Dropdown</option></select></label>
      {field.field_type === 'select' && <label>Dropdown choices, one per line<textarea required={!field.originalOptions} value={field.optionsText} onChange={event => edit(field.key, { optionsText: event.target.value })} /></label>}
      <label className="sm-checkbox"><input type="checkbox" checked={Boolean(field.is_required)} onChange={event => edit(field.key, { is_required: Number(event.target.checked) })} />Required</label>
      <button type="button" className="sm-btn" onClick={() => { setFields(current => current.filter(item => item.key !== field.key)); onDirty(true); }}>Remove field</button>
    </fieldset>)}
    {error && <ErrorState title="Enquiry form could not be saved" message={error} />}
    <footer><button type="button" className="sm-btn" disabled={fields.length >= 50} onClick={addField}>Add field</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save enquiry form'}</button></footer>
  </form></section>;
}

function CustomerPreview({ service, variant }: { service: ServiceDetail['service']; variant: Variant }) {
  const preview = useServiceRead('pricing', ['customer-preview', variant.id], signal => previewPricing({ variant_id: variant.id }, signal), { serviceId: service.id });
  const pricing: PreviewResult | null = preview.data ?? null;
  const error = preview.error && !preview.data ? workspaceError(preview.error) : '';
  const enquiry = variant.pricing.pricing_mode === 'enquiry_only';
  const bookable = pricing?.customer_display?.service_price != null && Number(pricing.customer_display.service_price) > 0;
  const image = assetUrl(variant.image_url || service.service_image);
  return <section className="sm-panel">
    <div className="sm-form">
      <h2>{service.name} · {variant.title}</h2>
      {image && <img className="sm-image-preview" src={image} alt="" />}
      {enquiry ? <p>Price on Enquiry</p> : bookable && pricing?.customer_display && <dl>
        {pricing.customer_display.mrp_source === 'approved_mrp' && <><dt>Approved MRP</dt><dd>{inr(pricing.customer_display.mrp)}</dd></>}
        <dt>Selling price</dt><dd>{inr(pricing.customer_display.service_price)}</dd>
        {pricing.customer_display.rp_available && <><dt>RP Price</dt><dd>{inr(pricing.customer_display.rp_price)} with {pricing.customer_display.rp_redeem_coins} coins</dd></>}
        {pricing.customer_display.earn_available && <><dt>Earn</dt><dd>{pricing.customer_display.earn_coins} coins</dd></>}
      </dl>}
      {error && <ErrorState title="Pricing preview unavailable" message={error} />}
      <p><strong>{enquiry ? 'Enquire Now' : bookable ? 'Book Now' : 'Booking preview pending'}</strong></p>
    </div>
    <ServiceContentTab serviceId={service.id} initialVariantId={variant.id} previewOnly onOpenDocuments={() => {}} />
  </section>;
}

function ServiceTaxDefaults({ service, onDirty, onSaved }: { service: ServiceDetail['service']; onDirty: (dirty: boolean) => void; onSaved: (message: string) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      await patchService(service.id, service.version, { hsn_sac: form.get('hsn_sac'), gst_rate: form.get('gst_rate'), confirm_live_change: form.get('confirm_live_change') === 'on', reason: 'Updated service tax defaults' });
      onSaved('Tax defaults saved.');
    } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <details className="sm-panel"><summary>Service GST defaults and HSN/SAC</summary>
    <form className="sm-form" onChange={() => onDirty(true)} onSubmit={event => void submit(event)}>
      <label>HSN/SAC<input name="hsn_sac" pattern="[0-9]{4,8}" maxLength={8} defaultValue={service.hsn_sac || ''} /></label>
      <label>Default GST rate (%)<input name="gst_rate" type="number" min="0" max="100" step="0.01" defaultValue={service.gst_rate ?? ''} /></label>
      {service.publication_status === 'published' && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />Apply the new default GST rate to live variants that inherit it.</label>}
      {error && <ErrorState title="Tax defaults could not be saved" message={error} />}
      <button className="sm-btn" disabled={saving}>{saving ? 'Saving…' : 'Save tax defaults'}</button>
    </form>
  </details>;
}

function VariantPricing({ service, variant, rewardCapability, onSaved, onDirty }: { service: ServiceDetail['service']; variant: Variant; rewardCapability: RewardRuleCapability | null; onSaved: (message: string) => void; onDirty: (dirty: boolean) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [preview, setPreview] = useState<PreviewResult | null>(null), [previewing, setPreviewing] = useState(false);
  // Only the latest preview request may update the panel: editing the form or asking again
  // aborts the earlier one, so a slow response can never show figures for older inputs.
  const previewRequest = useRef<AbortController | null>(null);
  const cancelPreview = () => { previewRequest.current?.abort(); previewRequest.current = null; setPreviewing(false); };
  useEffect(() => { const request = previewRequest; return () => request.current?.abort(); }, []);
  const live = service.publication_status === 'published' && Number(service.status) === 1 && Number(variant.status) === 1;
  const mrpSupported = 'approved_mrp' in variant; // migration 20261205_01 applied
  const initialRewardMode = Number(variant.can_earn_reward) ? Number(variant.can_redeem_reward) ? 'both' : 'earn' : Number(variant.can_redeem_reward) ? 'redeem' : 'none';
  const [rewardMode, setRewardMode] = useState(initialRewardMode);
  const [pricingMode, setPricingMode] = useState<PricingMode | ''>(variant.pricing_mode || '');
  const enquiryOnly = (pricingMode || service.pricing_mode) === 'enquiry_only';
  const body = (form: HTMLFormElement) => {
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const common = { pricing_mode: values.pricing_mode || null, reason: values.reason, version: variant.version, confirm_live_change: values.confirm_live_change === 'on' };
    if (enquiryOnly) return common;
    return {
      ...common, price: values.price, gst_rate: values.gst_rate,
      govt_fee_type: values.govt_fee_type, govt_fee: values.govt_fee_type === 'fixed' ? values.govt_fee : null, govt_fee_gst_applicable: values.govt_fee_gst_applicable === 'on' ? 1 : 0,
      follow_up_fee_type: values.follow_up_fee_type, follow_up_fee: values.follow_up_fee_type === 'fixed' ? values.follow_up_fee : null,
      rewards: {
        mode: rewardMode, earn_reward_type: values.earn_reward_type || variant.earn_reward_type || 'fixed',
        earn_reward_value: values.earn_reward_value || variant.earn_reward_value || '0', max_earn_reward: values.max_earn_reward ?? variant.max_earn_reward ?? '',
        redemption_type: values.redemption_type || variant.redemption_type || 'fixed', redemption_value: values.redemption_value || variant.redemption_value || '0',
        max_redemption_amount: values.max_redemption_amount ?? variant.max_redemption_amount ?? '',
      },
      mps_listed_price_reference: values.mps_listed_price_reference, mps_professional_fee_reference: values.mps_professional_fee_reference,
      reward_policy_acknowledged: values.reward_ack === 'on',
      wallet_balance: values.wallet_balance, offer_price: values.offer_price || undefined, service_gst_rate: service.gst_rate, service_pricing_mode: service.pricing_mode,
      ...(mrpSupported ? { approved_mrp: values.approved_mrp ?? '', price_includes_gst: values.price_includes_gst === '1' ? 1 : 0, mrp_approval_confirmed: values.mrp_ack === 'on' } : {}),
    };
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    try { await api.patch(`${masterApi}/variants/${variant.id}/pricing`, body(event.currentTarget)); onSaved(`Pricing for ${variant.variant_code || variant.title} saved. A new pricing version was recorded.`); }
    catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  const quote = async (form: HTMLFormElement) => {
    cancelPreview();
    const request = new AbortController(); previewRequest.current = request;
    setPreviewing(true); setError('');
    try { const result = await previewPricing({ ...body(form), variant_id: variant.id }, request.signal); if (previewRequest.current === request) setPreview(result); }
    catch (err) { if (previewRequest.current === request && !axios.isCancel(err)) setError(workspaceError(err)); }
    finally { if (previewRequest.current === request) { previewRequest.current = null; setPreviewing(false); } }
  };
  return <section className="sm-panel"><form className="sm-form" onSubmit={event => void save(event)} onChange={() => { cancelPreview(); setPreview(null); onDirty(true); }}>
    <div className="sm-toolbar"><div><strong>{variant.variant_code || 'No code'} · {variant.title}</strong><small> {modeLabel[variant.pricing?.pricing_mode || 'legacy']} · {Number(variant.status) ? 'Active' : 'Hidden until publish'}</small></div>{variant.pricing?.error && <span className="sm-error-text">{variant.pricing.error}</span>}</div>
    {variant.staged.length > 0 && <div className="sm-notice">Staged from import (applies on publish): {Object.entries(variant.staged[variant.staged.length - 1].payload.variant || {}).filter(([key]) => ['pricing_mode', 'price', 'gst_rate', 'govt_fee_type', 'govt_fee', 'follow_up_fee_type', 'follow_up_fee', 'redemption_value', 'earn_reward_value'].includes(key)).map(([key, value]) => `${key}: ${value ?? '—'}`).join(' · ') || 'activate variant'}</div>}
    <div className="sm-pricing-layout"><div className="sm-pricing-config">
    <label>Pricing type<select name="pricing_mode" value={pricingMode} onChange={event => setPricingMode(event.target.value as PricingMode | '')}><option value="">Inherit service ({modeLabel[service.pricing_mode]})</option><option value="fixed_price">Fixed Price</option><option value="enquiry_only">Enquiry Only</option><option value="legacy">Legacy (price includes GST)</option></select></label>
    {enquiryOnly && <p className="sm-notice">Price on Enquiry. Customers see Enquire Now. Existing pricing and reward settings are kept.</p>}
    <fieldset hidden={enquiryOnly} disabled={enquiryOnly} style={enquiryOnly ? { display: 'none' } : undefined}>
    <fieldset><legend>Service pricing &amp; GST</legend>
      <label>{(pricingMode || service.pricing_mode) === 'legacy' ? 'Selling price including GST (INR)' : 'Professional fee (INR)'}<input name="price" type="number" min="0" step="0.01" required defaultValue={variant.price} /></label>
      <label>GST rate override (%) — blank uses the service default<input name="gst_rate" type="number" min="0" max="100" step="0.01" defaultValue={variant.gst_rate || ''} /></label>
      {mrpSupported && <label>GST basis (fixed price only)<select name="price_includes_gst" defaultValue={String(Number(variant.price_includes_gst || 0))}><option value="0">Exclusive — GST is added to the fee</option><option value="1">Inclusive — the fee already contains GST</option></select></label>}
    </fieldset>
    <fieldset><legend>Additional fees</legend>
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
    <fieldset><legend>Reward mode</legend>
      <label>Reward mode<select name="reward_mode" value={rewardMode} onChange={event => setRewardMode(event.target.value)}><option value="none">No rewards</option><option value="earn" disabled={!rewardCapability?.can_configure && rewardMode !== 'earn'}>Earn only</option><option value="redeem" disabled={!rewardCapability?.can_configure && rewardMode !== 'redeem'}>Redeem only</option><option value="both" disabled={!rewardCapability?.can_configure && rewardMode !== 'both'}>Earn and redeem</option></select></label>
      {!rewardCapability?.can_configure && <div className="sm-notice">{rewardCapability?.reason || 'Checking reward-rule policy and wallet schema compatibility.'} Existing rules can be disabled; activation and rule changes stay blocked.</div>}
      {(rewardMode === 'earn' || rewardMode === 'both') && <fieldset disabled={!rewardCapability?.can_configure}>
        <legend>Earn rewards</legend>
        <label>Earning type<select name="earn_reward_type" defaultValue={variant.earn_reward_type}><option value="fixed">Fixed coins</option><option value="percentage">Percentage of fee basis</option></select></label>
        <label>Reward gain value (whole coins for fixed)<input name="earn_reward_value" type="number" min="0" step="0.01" defaultValue={variant.earn_reward_value} /></label>
        <label>Earning cap (coins, blank = none)<input name="max_earn_reward" type="number" min="0" step="1" defaultValue={variant.max_earn_reward || ''} /></label>
      </fieldset>}
      {(rewardMode === 'redeem' || rewardMode === 'both') && <fieldset disabled={!rewardCapability?.can_configure}>
        <legend>Redeem rewards</legend>
        <label>Maximum redemption type<select name="redemption_type" defaultValue={variant.redemption_type}><option value="fixed">Fixed coins (1 coin = ₹1)</option><option value="percentage">Percentage of fee basis</option></select></label>
        <label>Maximum redemption value<input name="redemption_value" type="number" min="0" step="0.01" defaultValue={variant.redemption_value} /></label>
        <label>Redemption cap (coins, blank = none)<input name="max_redemption_amount" type="number" min="0" step="1" defaultValue={variant.max_redemption_amount || ''} /></label>
      </fieldset>}
      {rewardCapability?.can_configure && rewardMode !== 'none' && <label className="sm-checkbox"><input type="checkbox" name="reward_ack" />I am authorised to apply the approved reward rules.</label>}
    </fieldset>
    <details className="sm-collapsible"><summary>Internal pricing references <small>Not shown to customers</small></summary><fieldset>
      <label>MPS listed price reference<input name="mps_listed_price_reference" type="number" min="0" step="0.01" defaultValue={variant.mps_listed_price_reference || ''} /></label>
      <label>MPS professional fee reference<input name="mps_professional_fee_reference" type="number" min="0" step="0.01" defaultValue={variant.mps_professional_fee_reference || ''} /></label>
      <p className="sm-help">MPS govt fee reference: {variant.mps_govt_fee_reference || '—'} · Sheet payable: {variant.sheet_payable_reference ? inr(variant.sheet_payable_reference) : '—'} · Input status: {variant.pricing_input_status || '—'}</p>
    </fieldset></details>
    </fieldset>
    </div>
    <aside className="sm-pricing-preview" hidden={enquiryOnly} aria-label="Customer pricing preview">
    <fieldset disabled={enquiryOnly}><legend>Customer pricing preview</legend>
      <p className="sm-help">Calculated by the server from the values in this form.</p>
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
    </aside>
    </div>
    {live && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />This variant is live. I confirm customers will pay the new price immediately.</label>}
    <input type="hidden" name="reason" value="Updated from Service Master" />
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save pricing'}</button></footer>
  </form></section>;
}

/** Visual emphasis for the figures customers act on (text labels carry the meaning; colour only reinforces it). */
const rowTone = (label: string) => label === 'RP price' ? 'sm-rp' : label === 'Final payable' ? 'sm-final' : /^(Earn on completion|Reward gain)$/.test(label) ? 'sm-earn' : undefined;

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
  return <dl className="sm-preview"><dt><strong>Effective RP price</strong></dt><dd />{rows.map(([label, value]) => <Fragment key={label}><dt className={rowTone(label)}>{label}</dt><dd className={rowTone(label)}>{value}</dd></Fragment>)}</dl>;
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
  return <dl className="sm-preview"><dt><strong>{title}</strong></dt><dd />{rows.map(([label, value]) => <Fragment key={label}><dt className={rowTone(label)}>{label}</dt><dd className={rowTone(label)}>{value}</dd></Fragment>)}{quote.additional_fee_notice && <><dt>Additional fees</dt><dd>{quote.additional_fee_notice}</dd></>}</dl>;
}


function VisibilityForm({ data, onSaved, onDirty }: { data: ServiceDetail; onSaved: (message: string) => void; onDirty: (dirty: boolean) => void }) {
  const { service } = data; const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    const body = { reason: form.get('reason'), sort_order: form.get('sort_order'), is_popular: form.get('is_popular') === 'on' ? 1 : 0, is_recommended: form.get('is_recommended') === 'on' ? 1 : 0, show_enquiry: service.pricing_mode === 'enquiry_only' || form.get('show_enquiry') === 'on' ? 1 : 0 };
    try { await patchService(service.id, service.version, body); onSaved('Visibility saved.'); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" onChange={() => onDirty(true)} onSubmit={event => void submit(event)}>
    <p className="sm-help">Publication <StatusBadge status={service.publication_status} /></p>
    <label>Display priority (lower shows first)<input name="sort_order" type="number" min="0" max="1000000" defaultValue={service.sort_order} /></label>
    <label className="sm-checkbox"><input type="checkbox" name="is_popular" defaultChecked={Number(service.is_popular) === 1} />Popular</label>
    <label className="sm-checkbox"><input type="checkbox" name="is_recommended" defaultChecked={Number(service.is_recommended) === 1} />Recommended</label>
    {service.pricing_mode !== 'enquiry_only' && <label className="sm-checkbox"><input type="checkbox" name="show_enquiry" defaultChecked={Number(service.show_enquiry) === 1} />Offer enquiries alongside booking</label>}
    <input type="hidden" name="reason" value="Updated from Service Master" />
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save visibility'}</button></footer>
  </form></section>;
}
