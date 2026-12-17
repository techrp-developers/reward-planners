import axios from 'axios';
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { assetUrl, inr, workspaceApi, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, Drawer, EmptyState, ErrorState, FieldError, FormField, LoadingState, PageHeader, RefreshStatus, StatusBadge, errorProps } from '../shared/WorkspaceUI';
import { useServiceRead, useServiceSnapshot } from '../shared/serviceRefresh';
import { parseServiceId, serviceMasterPath } from '../shared/serviceId';
import { PublicationDialog } from './ServiceMasterPage';
import BookingFormTab from './BookingFormTab';
import DocumentsTab from './DocumentsTab';
import ServiceContentTab from './ServiceContentTab';
import VariantPricingForm from './VariantPricingForm';
import { PRICING_MODES, choosablePricingModes, pricingModeHelp, getMasterService, getRewardRuleCapability, getServiceContent, masterApi, masterCategories, modeLabel, previewPricing, type EnquiryField, type MasterRow, type PricingMode, type PreviewResult, type RewardRuleCapability, type ServiceContent, type ServiceDetail, type Variant } from './masterApi';
import { fieldIndexOf, hasErrors, uniqueKey, validateEnquiryFields, type EnquiryFieldDraft } from './formFieldRules';

const sections = ['basic', 'variants', 'pricing', 'information', 'documents', 'booking', 'preview'] as const;
type Section = typeof sections[number];
const sectionLabel: Record<Section, string> = { basic: 'Basic information', variants: 'Variants', pricing: 'Pricing, GST & rewards', information: 'Service page content', documents: 'Required documents', booking: 'Customer form', preview: 'Preview & publication' };
/** Sections that edit one variant's commercial setup: in a mixed-mode service the manager picks the variant first. */
const variantSections: Section[] = ['pricing', 'booking'];
type Category = { id: number; name: string; service_scope: string | null };
/** Changes whenever any record the editor saves with an optimistic version changes. */
const detailSignature = (detail?: ServiceDetail | null) => detail ? [detail.service.version, detail.enquiry_version, ...detail.variants.map(variant => `${variant.id}:${variant.version}`)].join('|') : '';

export default function ServiceMasterEditor() {
  const { serviceId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  // /service/master/new has no :serviceId. Any other value must be a valid positive id: an invalid
  // one is an invalid route, never Create mode and never id 0.
  const creating = serviceId === undefined;
  const id = parseServiceId(serviceId);
  const editable = !creating && id !== null;
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false), [revision, setRevision] = useState(0);
  // The detail refreshes after every confirmed save (here, in another tab or by another
  // manager). While a form is dirty the editor keeps the snapshot it was opened with, so
  // entered values and the optimistic version sent on save never change underneath it.
  const detail = useServiceRead('service', 'detail', signal => getMasterService(id, signal), { serviceId: id ?? undefined, enabled: editable });
  const data = useServiceSnapshot(detail.data, dirty) ?? null;
  const changedElsewhere = dirty && Boolean(detail.data) && detailSignature(detail.data) !== detailSignature(data);
  const notFound = axios.isAxiosError(detail.error) && detail.error.response?.status === 404;
  const error = !data && detail.error ? workspaceError(detail.error) : '';
  const load = () => detail.refetch({ cancelRefetch: false });
  const categoryQuery = useServiceRead('categories', 'master', masterCategories);
  const categories: Category[] = categoryQuery.data || [];
  const categoryError = categoryQuery.error && !categoryQuery.data ? workspaceError(categoryQuery.error) : '';
  const requested = params.get('section');
  const section = !creating && sections.includes(requested as Section) ? requested as Section : !creating && requested === 'enquiry' ? 'booking' : 'basic';
  const variantId = Number(params.get('variant_id')) || null;
  // The pricing mode chosen in the open pricing form, before it is saved. Every mode-dependent
  // part of the editor reads the same effective mode, so nothing shows fields for the other mode.
  const [draftMode, setDraftMode] = useState<{ variantId: number; mode: PricingMode } | null>(null);
  const setSection = (next: Section, id: number | null = variantId, form?: 'booking' | 'enquiry') => {
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    setDirty(false); setDraftMode(null);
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
      onSaved={created => { const path = serviceMasterPath(created, '?section=variants'); setDirty(false); if (path) navigate(path, { replace: true }); else setNotice('Saved, but the server returned no valid service id. Open it from Service Master.'); }} />
  </div>;
  if (!editable || notFound) return <div className="sm-workspace">
    <ErrorState title={notFound ? 'Service not found' : 'Invalid service'} message={notFound ? 'Service not found.' : 'Invalid service. Please select a valid service from Service Master.'} />
    <Link className="sm-btn" to="/service/master"><ArrowLeft size={15} />Back to Service Master</Link>
  </div>;
  if (error) return <div className="sm-workspace"><ErrorState message={error} retry={() => void load()} /></div>;
  if (!data || Number(data.service.id) !== id) return <div className="sm-workspace"><LoadingState /></div>;
  const { service } = data;
  const savedModes = new Set(data.variants.map(variant => variant.pricing.pricing_mode));
  const mixedModes = savedModes.size > 1;
  const chooseVariant = mixedModes && !data.variants.some(variant => variant.id === variantId) && variantSections.includes(section);
  const selected = data.variants.find(variant => variant.id === variantId) || (chooseVariant ? undefined : data.variants[0]);
  // One authoritative effective mode: the unsaved choice in the pricing form, else the server's
  // resolved mode for the variant (its own mode or the service default), else the service default.
  const selectedMode: PricingMode = (selected && draftMode?.variantId === selected.id ? draftMode.mode : selected?.pricing.pricing_mode) ?? service.pricing_mode;
  const enquiryOnly = selectedMode === 'enquiry_only';
  const labelFor = (item: Section) => item === 'pricing' && enquiryOnly && !chooseVariant ? 'Enquiry configuration' : sectionLabel[item];
  const offerBothForms = !enquiryOnly && Number(service.show_enquiry) === 1;
  const showEnquiry = enquiryOnly || (offerBothForms && (params.get('form') === 'enquiry' || requested === 'enquiry'));
  // Confirmed saves invalidate the affected reads centrally (see ServiceRefreshScope).
  const saved = (message: string) => { setDirty(false); setDraftMode(null); setNotice(message); };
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
    <nav className="sm-tabs" aria-label="Service sections">{sections.map(item => <button key={item} className={section === item ? 'sm-tab-active' : ''} onClick={() => setSection(item)}>{labelFor(item)}</button>)}</nav>
    <Fragment key={revision}>
    {section === 'basic' && <BasicForm key={service.version} service={service} categories={categories} onDirty={setDirty} onSaved={() => saved('Service details saved.')} />}
    {section === 'variants' && <VariantsPanel data={data} onSaved={saved} openSection={setSection} />}
    {(section === 'pricing' || section === 'preview' || section === 'booking') && Boolean(data.variants.length) &&
      <label className="sm-panel sc-field">Variant<select value={selected?.id ?? ''} onChange={event => setSection(section, Number(event.target.value) || null)}>
        {!selected && <option value="">Select a variant</option>}
        {data.variants.map(variant => <option key={variant.id} value={variant.id}>{variant.title} — {PRICING_MODES.find(mode => mode.value === variant.pricing.pricing_mode)?.label}</option>)}
      </select>{mixedModes && <small>This service has both bookable and enquiry-only variants. Each variant shows only the settings for its own pricing mode.</small>}</label>}
    {chooseVariant && <EmptyState title="Select a variant" description="Choose the variant whose pricing, enquiry or customer form you want to edit." />}
    {section === 'pricing' && !chooseVariant && (selected ? <VariantPricingForm key={`${selected.id}:${selected.version}:${service.version}`} service={service} variant={selected} rewardCapability={rewardCapability} onSaved={saved} onDirty={setDirty}
      onModeChange={mode => setDraftMode({ variantId: selected.id, mode })} onOpenEnquiry={() => setSection('booking', selected.id)} /> : <EmptyState title="Add a variant to configure pricing or enquiries" />)}
    {section === 'pricing' && selected && selectedMode === 'fixed_price' && <ServiceTaxDefaults key={service.version} service={service} onDirty={setDirty} onSaved={saved} />}
    {section === 'information' && <ServiceContentTab key={variantId || 'common'} serviceId={service.id} initialVariantId={variantId} onOpenDocuments={() => setSection('documents')} onDirty={setDirty} />}
    {section === 'booking' && !chooseVariant && <>
      <p className="sm-notice">{enquiryOnly
        ? 'This variant is Enquiry Only: customers tap Enquire Now and answer the enquiry form below. There is no booking or online payment.'
        : 'This variant is bookable: customers tap Book Now and fill the booking details form below before Review & Pay.'}</p>
      {offerBothForms && <div className="sm-actions" aria-label="Form configuration">
        <button className="sm-btn" aria-pressed={!showEnquiry} onClick={() => setSection('booking', selected?.id ?? null, 'booking')}>Booking details form</button>
        <button className="sm-btn" aria-pressed={showEnquiry} onClick={() => setSection('booking', selected?.id ?? null, 'enquiry')}>Additional enquiry form</button>
        <small>Enquire Now is also offered alongside Book Now (set in Preview &amp; publication).</small>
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
  // New services default to Fixed Price; existing services keep their saved mode (legacy is never converted).
  const [defaultMode, setDefaultMode] = useState<PricingMode>(service?.pricing_mode || 'fixed_price');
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
      <label>Service code<input value={service?.service_code || ''} placeholder="Generated automatically on save" readOnly aria-readonly="true" />
        <small>Created from the service name, e.g. Income Tax Return → IT001.</small></label>
      <label>Category<select name="category_id" required key={categories.length} defaultValue={service?.category_id || categoryId || ''}><option value="">Select category</option>{categories.filter(c => c.service_scope === 'in_house').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Sub-category<input name="sub_category" maxLength={150} defaultValue={service?.sub_category || ''} /></label>
      {service?.service_image && <img className="sm-image-preview" src={assetUrl(service.service_image)} alt="Current service image" />}
      <label>Service image<input name="image" type="file" accept="image/png,image/jpeg,image/webp" /></label>
    </fieldset>
    <fieldset><legend>Service settings</legend>
      <label>Default pricing mode<select name="pricing_mode" value={defaultMode} onChange={event => setDefaultMode(event.target.value as PricingMode)}>{choosablePricingModes(service?.pricing_mode).map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select>
        <small>{pricingModeHelp(defaultMode)} Variants use this unless they set their own mode.</small></label>
      <label>Estimated processing days<input name="estimated_days" type="text" maxLength={100} placeholder="e.g. 5 or 2-7 days" defaultValue={service?.estimated_days ?? ''} /></label>
      <label>Featured<select name="is_featured" defaultValue={service?.is_featured || 0}><option value="0">No</option><option value="1">Yes</option></select></label>
    </fieldset>
    {service?.publication_status === 'published' && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />I confirm any pricing-mode change applies to customers immediately.</label>}
    <input type="hidden" name="reason" value={service ? 'Updated from Service Master' : 'Created draft from Service Master'} />
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving || !categories.length}>{saving ? 'Saving…' : service ? 'Save changes' : 'Save draft'}</button></footer>
  </form></section>;
}

function VariantsPanel({ data, onSaved, openSection }: { data: ServiceDetail; onSaved: (message: string) => void; openSection: (section: Section, id: number) => void }) {
  const [editor, setEditor] = useState<Variant | 'new' | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null), [deleteError, setDeleteError] = useState('');
  const [removeTestDrafts, setRemoveTestDrafts] = useState(false);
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
  const deleteVariant = async (variant: Variant) => {
    if (!window.confirm(`Permanently delete "${variant.title}"? This cannot be undone. ${removeTestDrafts ? 'Also remove its test cart items and booking drafts. ' : ''}Removed configuration${removeTestDrafts ? ' and test records' : ''} will be retained in Activity Logs. Orders, bundles and offers still block deletion.`)) return;
    setDeletingId(variant.id);
    setDeleteError('');
    try {
      await api.delete(`${workspaceApi}/catalog/variants/${variant.id}`, {
        data: { service_id: serviceId, reason: removeTestDrafts ? 'Deleted test variant with test cart items and booking drafts' : 'Deleted from Service Master', ...(removeTestDrafts ? { remove_test_drafts: true } : {}) },
      });
      setRemoveTestDrafts(false);
      onSaved(`Deleted variant "${variant.title}".`);
    } catch (err) {
      setDeleteError(workspaceError(err));
    } finally {
      setDeletingId(null);
    }
  };
  return <section className="sm-panel">
    <div className="sm-toolbar"><h2>Variants</h2><button className="sm-btn sm-primary" onClick={() => setEditor('new')}>Add variant</button></div>
    {deleteError && <ErrorState title="Variant not deleted" message={deleteError} />}
    {(deleteError.includes('cart items') || deleteError.includes('booking drafts') || removeTestDrafts) && <label className="sm-checkbox"><input type="checkbox" checked={removeTestDrafts} disabled={deletingId !== null} onChange={event => setRemoveTestDrafts(event.target.checked)} />Also remove test cart items and booking drafts when deleting. I confirm these are test records.</label>}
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
          {!(data.service.publication_status === 'published' && Number(variant.status) === 1) &&
            <button className="sm-text-btn" aria-label={`Delete variant ${variant.title}`} disabled={deletingId !== null} onClick={() => void deleteVariant(variant)}>{deletingId === variant.id ? 'Deleting…' : 'Delete'}</button>}
        </div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No variants yet" description="Add a variant to set its price and customize its service page." />}
    {editor && <VariantForm service={data.service} variant={editor === 'new' ? undefined : editor} firstVariant={data.variants[0]}
      onClose={() => setEditor(null)} onSaved={id => {
        setEditor(null);
        if (editor === 'new') openSection('pricing', id);
        onSaved('Variant saved.');
      }}
      onOpenContent={id => { setEditor(null); openSection('information', id); }} />}
  </section>;
}

function VariantForm({ service, variant, firstVariant, onClose, onSaved, onOpenContent }: { service: ServiceDetail['service']; variant?: Variant; firstVariant?: Variant; onClose: () => void; onSaved: (id: number) => void; onOpenContent: (id: number) => void }) {
  const [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState('');
  // The first variant's description is the common one. Other variants use it unless they have their own text.
  const isFirst = !firstVariant || firstVariant.id === variant?.id;
  const commonDescription = firstVariant?.short_description || '';
  const ownDescription = variant?.short_description || '';
  const [descriptionMode, setDescriptionMode] = useState<'common' | 'custom'>(() => isFirst || !variant || !ownDescription || ownDescription === commonDescription ? 'common' : 'custom');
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
      <label>Variant code<input value={variant?.variant_code || ''} placeholder="Generated automatically on save" readOnly aria-readonly="true" /><small>Created from the variant name, e.g. Proprietorship Firm → PF001.</small></label>
      {isFirst
        ? <label>Common description <small>Shared by every variant that uses the common description.</small><textarea name="short_description" rows={3} maxLength={5000} defaultValue={ownDescription} /></label>
        : <div className="sm-field">
          <span className="sm-field-label" id="variant-description-label">Description</span>
          <div className="sm-segmented" role="radiogroup" aria-labelledby="variant-description-label">
            <label><input type="radio" name="description_mode" value="common" checked={descriptionMode === 'common'} onChange={() => setDescriptionMode('common')} />Use common description</label>
            <label><input type="radio" name="description_mode" value="custom" checked={descriptionMode === 'custom'} onChange={() => setDescriptionMode('custom')} />Custom description</label>
          </div>
          {descriptionMode === 'common'
            ? <><p className="sm-common-description">{commonDescription || 'No common description yet. Add it on the first variant.'}</p><input type="hidden" name="short_description" value={commonDescription} /></>
            : <textarea aria-label="Custom description" name="short_description" rows={3} maxLength={5000} defaultValue={ownDescription === commonDescription ? '' : ownDescription} />}
        </div>}
      {variant?.image_url && <img className="sm-image-preview" src={assetUrl(variant.image_url)} alt="Current variant image" />}
      <label>Variant image<input type="file" name="image" accept="image/png,image/jpeg,image/webp" /></label>
      {service.service_image && <label className="sm-checkbox"><input type="checkbox" name="use_service_image" value="1" />Use service image when no file is selected</label>}
      {variant && Boolean(variant.status) && <label>Availability<select name="status" defaultValue={variant.status}><option value="1">{service.publication_status === 'published' ? 'Active' : 'Include when service is published'}</option><option value="0">Hidden</option></select></label>}
      <p className="sm-help">Pricing mode: {variant?.pricing_mode ? PRICING_MODES.find(mode => mode.value === variant.pricing_mode)?.label : `uses the service default (${PRICING_MODES.find(mode => mode.value === service.pricing_mode)?.label})`}. {variant ? 'Change it under Pricing or Enquiry configuration.' : 'After saving you can keep it or choose Fixed Price or Enquiry Only for this variant.'}</p>
      {!variant && <p className="sm-help">The variant also inherits the common service page content (sections and FAQ). Customise those later only where this variant differs.</p>}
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
  const [submitted, setSubmitted] = useState(false), [serverFieldErrors, setServerFieldErrors] = useState<{ index: number; message: string }[]>([]);
  const drafts: EnquiryFieldDraft[] = fields.map(({ label, field_name, field_type, optionsText, originalOptions }) => ({ label, field_name, field_type, optionsText, originalOptions }));
  const validationErrors = validateEnquiryFields(drafts);
  const edit = (key: string, patch: Partial<EditableEnquiryField>) => {
    setFields(current => current.map(field => {
      if (field.key !== key) return field;
      if (patch.label === undefined) return { ...field, ...patch };
      // The key is made from the question for new fields; saved fields keep theirs (answers are stored under it).
      const field_name = field.id ? field.field_name : uniqueKey(patch.label, new Set(current.filter(item => item.key !== key).map(item => item.field_name)), 'question');
      return { ...field, ...patch, field_name };
    }));
    setError(''); setServerFieldErrors([]); onDirty(true);
  };
  const addField = () => {
    const key = crypto.randomUUID();
    setFields(current => [...current, { key, label: '', field_name: '', field_type: 'text', optionsText: '', is_required: 0 }]);
    setSubmitted(false); setError(''); setServerFieldErrors([]);
    onDirty(true);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSubmitted(true); setError(''); setServerFieldErrors([]);
    if (hasErrors(validationErrors)) {
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true);
    try {
      await api.put(`${masterApi}/services/${data.service.id}/enquiry-form`, { version: data.enquiry_version,
        fields: fields.map(({ id, label, field_name, field_type, is_required, optionsText, originalOptions }) => ({
          id, label, field_name, field_type, is_required: Number(Boolean(is_required)),
          options_text: originalOptions && optionsText === enquiryChoices(originalOptions) ? originalOptions : optionsText,
        })) });
      onSaved('Enquiry form saved.');
    } catch (err) {
      const responseErrors = (err as { response?: { data?: { errors?: unknown } } }).response?.data?.errors;
      const messages = Array.isArray(responseErrors) && responseErrors.every(message => typeof message === 'string') ? responseErrors as string[] : [workspaceError(err)];
      const indexed = messages.flatMap(message => { const index = fieldIndexOf(message); return index === null ? [] : [{ index, message }]; });
      setServerFieldErrors(indexed); setError(messages.filter(message => fieldIndexOf(message) === null).join(' · '));
    } finally { setSaving(false); }
  };
  return <section className="sm-panel"><form className="sm-form" noValidate onSubmit={event => void submit(event)}>
    <h2>Enquiry form</h2><p className="sm-help">Add the questions customers answer when they tap Enquire Now. Customer name, mobile, email and city are collected automatically.</p>
    <button type="button" className="sm-text-btn" onClick={onOpenContent}>Edit customer instructions in Service page content</button>
    {fields.map((field, index) => {
      const errors = submitted ? validationErrors[index] : {};
      const serverErrors = serverFieldErrors.filter(item => item.index === index).map(item => item.message);
      const id = (name: string) => `ef-${field.key}-${name}`;
      const labelError = errors.label || errors.key || serverErrors.find(message => /label|question|key|field name/i.test(message));
      const optionsError = errors.options || serverErrors.find(message => /option|choice/i.test(message));
      return <fieldset key={field.key}><legend>Question {index + 1}</legend>
        <FormField label="Question" id={id('label')} error={labelError} required>
          <input id={id('label')} value={field.label} maxLength={255} onChange={event => edit(field.key, { label: event.target.value })} {...errorProps(id('label'), labelError)} />
        </FormField>
        <FormField label="Answer type" id={id('type')} required>
          <select id={id('type')} value={field.field_type} onChange={event => edit(field.key, { field_type: event.target.value })}><option value="text">Short text</option><option value="number">Number</option><option value="textarea">Long text</option><option value="select">Dropdown</option></select>
        </FormField>
        {field.field_type === 'select' && <FormField label="Dropdown choices, one per line" id={id('options')} error={optionsError} required>
          <textarea id={id('options')} rows={3} value={field.optionsText} onChange={event => edit(field.key, { optionsText: event.target.value })} {...errorProps(id('options'), optionsError)} />
        </FormField>}
        <label className="sm-checkbox"><input type="checkbox" checked={Boolean(field.is_required)} onChange={event => edit(field.key, { is_required: event.target.checked ? 1 : 0 })} />Answer is required</label>
        {serverErrors.filter(message => !/label|question|key|field name|option|choice/i.test(message)).map(message => <FieldError key={message} id={id('server-error')} message={message} />)}
        <button type="button" className="sm-btn" onClick={() => { setFields(current => current.filter(item => item.key !== field.key)); setError(''); setServerFieldErrors([]); onDirty(true); }}>Remove field</button>
      </fieldset>;
    })}
    {error && <ErrorState title="Enquiry form could not be saved" message={error} />}
    <footer><button type="button" className="sm-btn" disabled={fields.length >= 50} onClick={addField}>Add field</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save enquiry form'}</button></footer>
  </form></section>;
}

function CustomerPreview({ service, variant }: { service: ServiceDetail['service']; variant: Variant }) {
  const enquiryVariant = variant.pricing.pricing_mode === 'enquiry_only';
  const preview = useServiceRead('pricing', ['customer-preview', variant.id], signal => previewPricing({ variant_id: variant.id }, signal), { serviceId: service.id, enabled: !enquiryVariant });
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
        <dt>MRP</dt><dd>{inr(pricing.customer_display.service_price)}</dd>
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
  return <details className="sm-panel"><summary>Tax defaults (HSN/SAC and default GST rate) <small>Administrative</small></summary>
    <form className="sm-form" onChange={() => onDirty(true)} onSubmit={event => void submit(event)}>
      <label>HSN/SAC<input name="hsn_sac" pattern="[0-9]{4,8}" maxLength={8} defaultValue={service.hsn_sac || ''} /></label>
      <label>Default GST rate (%)<input name="gst_rate" type="number" min="0" max="100" step="0.01" defaultValue={service.gst_rate ?? ''} /></label>
      {service.publication_status === 'published' && <label className="sm-checkbox"><input type="checkbox" name="confirm_live_change" />Apply the new default GST rate to live variants that inherit it.</label>}
      {error && <ErrorState title="Tax defaults could not be saved" message={error} />}
      <button className="sm-btn" disabled={saving}>{saving ? 'Saving…' : 'Save tax defaults'}</button>
    </form>
  </details>;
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
    {service.pricing_mode !== 'enquiry_only' && <label className="sm-checkbox"><input type="checkbox" name="show_enquiry" defaultChecked={Number(service.show_enquiry) === 1} />Also offer Enquire Now on bookable variants</label>}
    <input type="hidden" name="reason" value="Updated from Service Master" />
    {error && <ErrorState message={error} />}
    <footer><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : 'Save visibility'}</button></footer>
  </form></section>;
}
