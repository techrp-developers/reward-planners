import { api } from '../../../../common/api/api';
import { workspaceApi, type PageData } from '../shared/workspaceApi';
import { parseServiceId } from '../shared/serviceId';

export const masterApi = `${workspaceApi}/master`;
export type PricingMode = 'legacy' | 'fixed_price' | 'enquiry_only';
export type FeeType = 'none' | 'fixed' | 'at_actual' | 'enquiry';
export type Publication = 'draft' | 'published' | 'archived';

/** Server-calculated pricing fields. The dashboard never computes payable amounts itself. */
export interface PricingFields {
  pricing_mode: PricingMode; error?: string | null; pricing_version?: number;
  service_code?: string | null; variant_code?: string | null; hsn_sac?: string | null;
  mrp_excl_gst?: string | null; effective_professional_fee?: string | null; gst_rate?: string | null; gst_amount?: string | null;
  govt_fee_type?: FeeType; govt_fee?: string | null; follow_up_fee_type?: FeeType; follow_up_fee?: string | null;
  max_reward_redemption?: string | null; max_redeem_coins?: number; reward_gain?: string | null; reward_coins?: number;
  payable_without_redemption?: string | null; payable_with_max_redemption?: string | null; final_payable_amount?: string | null;
  has_additional_fees?: boolean; additional_fee_notice?: string | null; show_enquiry?: number;
}
export interface MasterRow extends PricingFields {
  variant_id: number; service_id: number; code: string | null; service_name: string; variant_title: string; variant_name: string;
  category_id: number; category_name: string | null; provider: string | null; publication_status: Publication; version: string;
  service_status: number; variant_status: number; staged_changes: number; needs_classification: boolean; updated_at: string | null;
  raw_price: string; original_price: string | null; approved_mrp: string | null; price_includes_gst: number; mrp_supported?: boolean;
  can_earn_reward: number; earn_reward_type: 'fixed' | 'percentage'; earn_reward_value: string; max_earn_reward: string | null;
  can_redeem_reward: number; redemption_type: 'fixed' | 'percentage'; redemption_value: string; max_redemption_amount: string | null;
}
export interface MasterServiceRow {
  id: number; name: string; service_code: string | null; service_image: string | null; category_name: string | null;
  variant_count: number; pricing_mode: PricingMode | 'mixed'; price_from: string | null;
  rewards_configured: boolean; publication_status: Publication; has_staging: number; has_description: number;
}
export const listMasterServices = async (params: Record<string, string | number | undefined>, signal?: AbortSignal) =>
  (await api.get<{ data: PageData<MasterServiceRow> }>(`${masterApi}/services`, { params: { ...params, view: 'services' }, signal })).data.data;
export interface Quote extends PricingFields {
  professional_fee: string; promo_discount: string; applied_reward_redemption: string; reward_coins_used: number;
  taxable_amount: string | null; order_price: string; reward_coins: number; reward_fraction_pending: boolean; redemption_tax_treatment?: string;
}
export interface PriceDisplay {
  mrp: string | null; mrp_source: 'approved_mrp' | 'regular_price' | null; regular_price: string | null; service_price: string | null;
  has_strike_through: boolean; discount_percent: number | null; discount_source: 'offer' | 'approved_mrp' | null;
  price_comparison: { type: 'promotional_offer' | 'approved_mrp' | 'none'; compare_price: string | null; sale_price: string | null; saving: string; is_promotion: boolean };
  rp_available: boolean; rp_price: string | null; rp_redeem_coins: number; rp_benefit: string; rp_unavailable_reason: string | null;
  earn_available: boolean; earn_coins: number;
}
export interface PricingSteps {
  approved_mrp: string | null; mrp_shown: string | null; mrp_source: string | null; regular_payable: string; offer_payable: string | null; service_price: string;
  requested_coins: number | null; wallet_balance: number | null; actual_eligible_coins: number; max_redeemable_coins: number; max_eligible_coins: number;
  rp_coins: number; coin_value: string; rp_benefit: string; gst_inclusive: boolean; gst_rate: string | null; taxable_amount: string | null; gst_amount: string | null;
  govt_fee_type: FeeType; govt_fee: string | null; follow_up_fee_type: FeeType; follow_up_fee: string | null; additional_fee_notice: string | null;
  rp_price: string; max_rp_price: string; earn_coins: number; reward_fraction_pending: boolean; redemption_tax_treatment: string | null;
}
export interface PreviewResult {
  without_redemption?: Quote; with_redemption?: Quote; applied_coins?: number; wallet_balance?: number | null; note?: string; pricing_mode?: string; message?: string;
  steps?: PricingSteps; customer_display?: PriceDisplay; configured_display?: PriceDisplay; warnings?: string[];
  wallet_capabilities?: { redemption_enabled: boolean; earning_enabled: boolean; unavailable_reason: string | null };
}
export interface Variant {
  id: number; service_id: number; variant_code: string | null; variant_name: string; title: string; status: number; version: string;
  price: string; original_price: string | null; pricing_mode: PricingMode | null; gst_rate: string | null;
  short_description: string | null; image_url: string | null;
  govt_fee_type: FeeType; govt_fee: string | null; govt_fee_gst_applicable: number; follow_up_fee_type: FeeType; follow_up_fee: string | null;
  can_earn_reward: number; earn_reward_type: 'fixed' | 'percentage'; earn_reward_value: string; max_earn_reward: string | null;
  can_redeem_reward: number; redemption_type: 'fixed' | 'percentage'; redemption_value: string; max_redemption_amount: string | null;
  mps_listed_price_reference: string | null; mps_professional_fee_reference: string | null; mps_govt_fee_reference: string | null;
  pricing_input_status: string | null; sheet_payable_reference: string | null; pricing_version: number;
  /** Present once migration 20261205_01 is applied. */
  approved_mrp?: string | null; mrp_approved_at?: string | null; price_includes_gst?: number;
  pricing: PricingFields; staged: { id: number; code: string; payload: { variant?: Partial<Variant>; activate?: boolean }; created_at: string }[];
  sections: { id: number; section_type: string; title: string | null; content: unknown }[];
}
export interface ServiceDetail {
  service: {
    id: number; name: string; description: string | null; category_id: number; category_name: string | null; status: number; version: string;
    service_image: string | null;
    service_code: string | null; sub_category: string | null; hsn_sac: string | null; gst_rate: string | null; customer_segment: string | null;
    fee_basis: string | null; tat_text: string | null; provider_type: string | null; provider_name: string | null; estimated_days: string | number | null;
    pricing_mode: PricingMode; publication_status: Publication; show_enquiry: number; is_featured: number; is_popular: number; is_recommended: number;
    sort_order: number; service_scope: string | null; needs_classification: boolean; master_meta: Record<string, unknown> | null;
  };
  variants: Variant[];
  sections: { id: number; section_type: string; title: string | null; content: unknown }[];
  documents: { id: number; document_name: string; document_key: string; requirement_type: string; condition_note: string | null; is_mandatory: number }[];
  enquiry_fields: EnquiryField[];
  enquiry_version: string;
  order_count: number;
}
export interface EnquiryField { id: number; label: string; field_name: string; field_type: string; is_required: number; options: string | null }
export interface ImportEntry {
  code: string; row_number: number; name: string; action: 'new_service' | 'new_variant' | 'bind_existing' | 'update_existing';
  status: 'new' | 'update' | 'unchanged' | 'invalid'; errors: string[]; warnings: string[]; enquiry_only?: boolean; will_stage?: boolean;
  parent_code?: string; service_name?: string; variant_title?: string; sheet_payable: string | null;
  check: { with_max: string; without: string; taxable: string; gst: string } | null;
  old_price?: { pricing_mode: string; price: string; payable: string | null }; new_price?: { pricing_mode: string; price: string | null; payable_without_redemption: string | null; payable_with_max_redemption: string | null };
}
export interface ImportSummary { total: number; file_errors: string[]; new_services: number; new_variants: number; updates: number; unchanged: number; enquiry_only: number; invalid: number; duplicates: number; with_warnings: number; staged_for_publish: number; previously_committed_batch?: number; }

export interface RewardRuleCapability {
  can_configure: boolean; reason: string | null; policy_approved: boolean; schema_compatible: boolean;
  wallet_settlement_enabled: boolean; operational_rewards_enabled: boolean; wallet_reason: string | null;
}
export interface MasterList extends PageData<MasterRow> { mrp_supported: boolean; }
export const listMaster = async (params: Record<string, string | number | undefined>) => (await api.get<{ data: MasterList }>(`${masterApi}/services`, { params })).data.data;
export class InvalidServiceIdError extends Error { constructor() { super('Invalid service. Please select a valid service from Service Master.'); this.name = 'InvalidServiceIdError'; } }
/** Rejects an invalid id locally: no request is made and the id is never coerced to 0. */
export const getMasterService = async (id: unknown, signal?: AbortSignal) => {
  const serviceId = parseServiceId(id);
  if (serviceId === null) throw new InvalidServiceIdError();
  return (await api.get<{ data: ServiceDetail }>(`${masterApi}/services/${serviceId}`, { params: { scope: 'in_house' }, signal })).data.data;
};
export const masterCategories = async (signal?: AbortSignal) => (await api.get<{ data: { id: number; name: string; service_scope: string | null; status: number }[] }>(`${masterApi}/categories`, { signal })).data.data;
export const previewPricing = async (body: Record<string, unknown>, signal?: AbortSignal) => (await api.post<{ data: PreviewResult }>(`${masterApi}/pricing/preview`, body, { signal })).data.data;
export const getRewardRuleCapability = async () => (await api.get<{ data: RewardRuleCapability }>(`${workspaceApi}/reward-rules/capabilities`)).data.data;
export const publicationAction = async (id: number, action: 'publish' | 'unpublish' | 'archive' | 'discard-staged', body: Record<string, unknown>) => (await api.post(`${masterApi}/services/${id}/${action}`, body)).data.data;
export async function downloadFile(path: string, fileName: string) {
  const response = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a'); link.href = url; link.download = fileName; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const modeLabel: Record<PricingMode, string> = { legacy: 'Legacy (GST incl.)', fixed_price: 'Fixed + GST', enquiry_only: 'Enquiry only' };
/** The three pricing modes the server supports (services.pricing_mode / service_variants.pricing_mode). */
export const PRICING_MODES: { value: PricingMode; label: string; help: string }[] = [
  { value: 'fixed_price', label: 'Fixed Price', help: 'Customer can book and pay online.' },
  { value: 'enquiry_only', label: 'Enquiry Only', help: 'Customer submits requirements for a quotation.' },
  { value: 'legacy', label: 'Legacy Pricing', help: 'Existing GST-inclusive pricing.' },
];
/** Modes a manager can choose: Fixed Price or Enquiry Only. Legacy stays listed only while a record still uses it. */
export const choosablePricingModes = (current?: PricingMode | null) => PRICING_MODES.filter(mode => mode.value !== 'legacy' || current === 'legacy');
export const pricingModeHelp = (mode: PricingMode) => PRICING_MODES.find(item => item.value === mode)?.help ?? '';
export const feeLabel = (type?: FeeType, amount?: string | null) => type === 'fixed' ? amount ?? '—' : type === 'at_actual' ? 'At actual' : type === 'enquiry' ? 'On enquiry' : type === 'none' ? 'Nil' : '—';

// ---------------------------------------------------------------- Booking Form Configuration
export type BookingInputType = 'text' | 'number' | 'email' | 'mobile' | 'date' | 'dropdown' | 'radio' | 'checkbox' | 'textarea';
export interface BookingRule { field: string; op: 'equals' | 'not_equals' | 'in' | 'not_in' | 'filled' | 'empty'; value?: string | string[] }
export interface BookingField {
  key: string; label: string; input_type: BookingInputType; placeholder: string | null; help_text: string | null;
  options: { value: string; label: string }[] | null; is_required: boolean; visible_when: BookingRule | null; required_when: BookingRule | null;
  validation: Record<string, string | number>; prefill: 'name' | 'mobile' | 'email' | null; variant_ids: number[] | null; sort_order: number; is_active: boolean;
}
export interface BookingDefinition { fields: BookingField[]; settings: { address_requirement: 'billing' | 'service_location'; allow_someone_else: boolean } }
export interface BookingFormVersion { id: number; version_no: number | null; state: string; definition: BookingDefinition; note: string | null; updated_at: string; published_at: string | null; token: string }
export interface BookingDocument {
  id: number; document_name: string; document_key: string; requirement_type: string; is_mandatory: number; condition_note: string | null;
  condition_rule: BookingRule | null; applies_to_variant_ids: number[] | null; instructions: string | null; is_expirable: number; requires_document_number: number; number_label: string | null;
}
export interface BookingFormConfig {
  service: { id: number; name: string; pricing_mode: PricingMode; publication_status: Publication };
  variants: { id: number; title: string; variant_name: string; variant_code: string | null; status: number; pricing_mode: PricingMode | null }[];
  input_types: BookingInputType[]; rule_ops: BookingRule['op'][]; formats: string[]; prefill: ('name' | 'mobile' | 'email')[]; address_requirements: string[];
  published: BookingFormVersion | null; draft: BookingFormVersion | null; documents: BookingDocument[]; orders_with_snapshot: number; enquiry_only: boolean;
}
const bookingForm = (id: number) => `${masterApi}/services/${id}/booking-form`;
export const getBookingForm = async (id: number, signal?: AbortSignal) => (await api.get<{ data: BookingFormConfig }>(bookingForm(id), { signal })).data.data;
export const saveBookingFormDraft = async (id: number, body: { definition: BookingDefinition; token?: string }) => (await api.put<{ data: { draft: BookingFormVersion; warnings: string[] } }>(`${bookingForm(id)}/draft`, body)).data.data;
export const bookingFormAction = async (id: number, action: 'publish' | 'discard', body: { reason?: string; token?: string }) => (await api.post<{ data: { version_no?: number; warnings?: string[]; discarded?: boolean } }>(`${bookingForm(id)}/${action}`, body)).data.data;
export const bookingFormVersions = async (id: number) => (await api.get<{ data: { id: number; version_no: number; state: string; note: string | null; published_at: string | null; updated_at: string; published_by_name: string | null }[] }>(`${bookingForm(id)}/versions`)).data.data;
export const restoreBookingForm = async (id: number, versionId: number, reason: string) => (await api.post(`${bookingForm(id)}/versions/${versionId}/restore`, { reason })).data.data;

// ---------------------------------------------------------------- Document configuration (Draft -> Approval -> Publish)
export interface DocumentDefinitionItem {
  is_common?: boolean;
  document_key: string; document_name: string; document_type: string | null; subject: 'applicant' | 'order';
  requirement_type: 'mandatory' | 'optional' | 'conditional'; condition_rule: BookingRule | null; condition_note: string | null;
  applies_to_variant_ids: number[] | null; instructions: string | null; requires_document_number: boolean; number_label: string | null;
  is_expirable: boolean; sort_order: number;
}
export interface DocumentVersion {
  id: number; version_no: number | null; state: string; review_state: 'editing' | 'submitted' | 'approved'; source: string | null; note: string | null;
  definition: { documents: DocumentDefinitionItem[]; custom_variant_ids?: number[] }; updated_by_name: string | null; submitted_by: number | null; submitted_by_name: string | null; submitted_at: string | null;
  approved_by_name: string | null; approved_at: string | null; published_by_name: string | null; published_at: string | null; updated_at: string; token: string;
}
export interface DocumentConfig {
  service: { id: number; name: string; publication_status: Publication };
  variants: { id: number; title: string; variant_code: string | null; status: number }[];
  condition_fields: { key: string; label: string; input_type: string; options: { value: string; label: string }[] | null }[];
  rule_ops: BookingRule['op'][];
  live: { version_no: number | null; documents: DocumentDefinitionItem[]; custom_variant_ids: number[] };
  draft: (DocumentVersion & { validation: { errors: string[]; warnings: string[] } }) | null;
  orders_with_frozen_requirements: number; orders_to_freeze_on_publish: number;
}
export interface DocumentPreview {
  source: 'draft' | 'live'; variant_id: number | null;
  documents: { document_key: string; document_name: string; requirement: string; requirement_type: string; condition_note: string | null; instructions: string | null; requires_document_number: boolean; number_label: string | null; is_expirable: boolean; subject: string }[];
  excluded: { document_key: string; document_name: string; reason: string }[];
}
const documentsPath = (id: number) => `${masterApi}/services/${id}/documents`;
export const getDocumentConfig = async (id: number, signal?: AbortSignal) => (await api.get<{ data: DocumentConfig }>(documentsPath(id), { signal })).data.data;
export const saveDocumentDraft = async (id: number, body: { definition: { documents: DocumentDefinitionItem[]; custom_variant_ids: number[] }; token?: string }) => (await api.put<{ data: { draft: DocumentVersion; warnings: string[] } }>(`${documentsPath(id)}/draft`, body)).data.data;
export const documentAction = async (id: number, action: 'submit' | 'approve' | 'send-back' | 'publish' | 'discard', body: { token?: string; note?: string; reason?: string }) => (await api.post<{ data: Record<string, unknown> }>(`${documentsPath(id)}/${action}`, body)).data.data;
export const previewDocuments = async (id: number, body: { source: 'draft' | 'live'; variant_id: number | null; answers: Record<string, unknown> }) => (await api.post<{ data: DocumentPreview }>(`${documentsPath(id)}/preview`, body)).data.data;
/** Document names already used by any service (Aadhaar, PAN, …), most used first. */
export interface DocumentSuggestion { document_key: string; document_name: string; document_type: string | null; subject: 'applicant' | 'order'; instructions: string | null; used_by: number }
export const getDocumentSuggestions = async (signal?: AbortSignal) => (await api.get<{ data: DocumentSuggestion[] }>(`${masterApi}/documents/suggestions`, { signal })).data.data;
export const documentVersions = async (id: number) => (await api.get<{ data: (DocumentVersion & { documents: number })[] }>(`${documentsPath(id)}/versions`)).data.data;
export const rollbackDocuments = async (id: number, versionId: number, body: { reason: string; use?: 'definition' | 'before_publish' }) => (await api.post(`${documentsPath(id)}/versions/${versionId}/rollback`, body)).data.data;

// ---------------------------------------------------------------- service page content
/**
 * Customer-facing service page content. Common content is stored once per service; each
 * variant inherits it per section unless it is customised for that variant. Documents are
 * managed in the Documents tab; here they are only previewed per variant.
 */
export type ContentSection = 'description' | 'included' | 'journey' | 'important' | 'faq';
export type ContentSource = 'inherited' | 'custom' | 'not_configured';
export interface ContentLines { title: string; lines: string[] }
export interface DescriptionContent { text: string }
export interface IncludedContent { features: string[]; details: string[] }
export interface JourneyContent { title: string; steps: { title: string; text: string }[] }
export interface ImportantContent { when_required: ContentLines | null; paragraphs: ContentLines[] }
export interface FaqContent { title: string; items: { question: string; answer: string }[] }
export interface ContentValues { description: DescriptionContent; included: IncludedContent; journey: JourneyContent; important: ImportantContent; faq: FaqContent }
export interface ContentDocument { document_key: string; document_name: string; requirement: 'mandatory' | 'optional'; requirement_type: string; condition_note: string | null }
export interface VariantContent {
  sources: Record<ContentSection, ContentSource>;
  /** What customers see for this variant (resolved). */
  effective: ContentValues;
  /** The variant's own content for custom sections; null where it inherits. */
  custom: { [K in ContentSection]: ContentValues[K] | null };
  documents: ContentDocument[];
}
export interface ServiceContent {
  schema_ready: boolean;
  service: { id: number; name: string };
  variants: { id: number; name: string; title: string; short_description: string; status: number }[];
  common: { value: ContentValues; configured: Record<ContentSection, boolean> };
  by_variant: Record<string, VariantContent>;
}
export const getServiceContent = async (id: number, signal?: AbortSignal) => (await api.get<{ data: ServiceContent }>(`${masterApi}/services/${id}/content`, { signal })).data.data;
/** scope 'common' saves the service-level content; a variant id saves that variant's custom content. */
export const saveServiceContent = async <K extends ContentSection>(id: number, section: K, body: { scope: 'common' | number; value: ContentValues[K]; reason?: string }) => (await api.put(`${masterApi}/services/${id}/content/${section}`, body)).data.data;
/** Removes the variant's custom content for the section so it inherits common content again. */
export const resetServiceContent = async (id: number, section: ContentSection, variantId: number) => (await api.post(`${masterApi}/services/${id}/content/${section}/reset`, { variant_id: variantId })).data.data;

// ---------------------------------------------------------------- Simple bulk upload (one row per variant)
export interface BulkRow {
  row_number: number; category: string; category_id: number | null; service: string; variant: string; pricing_mode: 'fixed_price' | 'enquiry_only' | null;
  price: string | null; gst_rate: string | null; gst_included: boolean | null; description: string; errors: string[]; warnings: string[];
  status: 'new_service' | 'new_variant' | 'exists' | 'invalid'; result?: 'created' | 'failed'; service_code?: string | null; variant_code?: string | null;
}
export interface BulkResult {
  committed: boolean; rows: BulkRow[];
  summary: { total: number; new_services: number; new_variants: number; existing: number; invalid: number; enquiry: number; created?: number; failed?: number };
}
export const bulkUpload = async (file: File, categoryId: string, commit: boolean) => {
  const form = new FormData();
  form.append('file', file);
  if (categoryId) form.append('category_id', categoryId);
  form.append('commit', commit ? '1' : '0');
  return (await api.post<{ data: BulkResult }>(`${masterApi}/bulk/upload`, form)).data.data;
};
