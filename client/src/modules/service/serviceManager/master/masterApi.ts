import { api } from '../../../../common/api/api';
import { workspaceApi, type PageData } from '../shared/workspaceApi';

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
  max_reward_redemption?: string | null; reward_gain?: string | null;
  payable_without_redemption?: string | null; payable_with_max_redemption?: string | null; final_payable_amount?: string | null;
  has_additional_fees?: boolean; additional_fee_notice?: string | null; show_enquiry?: number;
}
export interface MasterRow extends PricingFields {
  variant_id: number; service_id: number; code: string | null; service_name: string; variant_title: string; variant_name: string;
  category_id: number; category_name: string | null; provider: string | null; publication_status: Publication;
  service_status: number; variant_status: number; staged_changes: number; needs_classification: boolean; updated_at: string | null; raw_price: string;
}
export interface Quote extends PricingFields {
  professional_fee: string; promo_discount: string; applied_reward_redemption: string; reward_coins_used: number;
  taxable_amount: string | null; order_price: string; reward_coins: number; reward_fraction_pending: boolean; redemption_tax_treatment?: string;
}
export interface PreviewResult { without_redemption?: Quote; with_redemption?: Quote; applied_coins?: number; wallet_balance?: number | null; note?: string; pricing_mode?: string; message?: string; }
export interface Variant {
  id: number; service_id: number; variant_code: string | null; variant_name: string; title: string; status: number; version: string;
  price: string; original_price: string | null; pricing_mode: PricingMode | null; gst_rate: string | null;
  govt_fee_type: FeeType; govt_fee: string | null; govt_fee_gst_applicable: number; follow_up_fee_type: FeeType; follow_up_fee: string | null;
  can_earn_reward: number; earn_reward_type: 'fixed' | 'percentage'; earn_reward_value: string; max_earn_reward: string | null;
  can_redeem_reward: number; redemption_type: 'fixed' | 'percentage'; redemption_value: string; max_redemption_amount: string | null;
  mps_listed_price_reference: string | null; mps_professional_fee_reference: string | null; mps_govt_fee_reference: string | null;
  pricing_input_status: string | null; sheet_payable_reference: string | null; pricing_version: number;
  pricing: PricingFields; staged: { id: number; code: string; payload: { variant?: Partial<Variant>; activate?: boolean }; created_at: string }[];
  sections: { id: number; section_type: string; title: string | null; content: unknown }[];
}
export interface ServiceDetail {
  service: {
    id: number; name: string; description: string | null; category_id: number; category_name: string | null; status: number; version: string;
    service_code: string | null; sub_category: string | null; hsn_sac: string | null; gst_rate: string | null; customer_segment: string | null;
    fee_basis: string | null; tat_text: string | null; provider_type: string | null; provider_name: string | null; estimated_days: number | null;
    pricing_mode: PricingMode; publication_status: Publication; show_enquiry: number; is_featured: number; is_popular: number; is_recommended: number;
    sort_order: number; service_scope: string | null; needs_classification: boolean; master_meta: Record<string, unknown> | null;
  };
  variants: Variant[];
  sections: { id: number; section_type: string; title: string | null; content: unknown }[];
  documents: { id: number; document_name: string; document_key: string; requirement_type: string; condition_note: string | null; is_mandatory: number }[];
  enquiry_fields: { id: number; label: string; field_name: string; field_type: string; is_required: number }[];
  order_count: number;
}
export interface ImportEntry {
  code: string; row_number: number; name: string; action: 'new_service' | 'new_variant' | 'bind_existing' | 'update_existing';
  status: 'new' | 'update' | 'unchanged' | 'invalid'; errors: string[]; warnings: string[]; enquiry_only?: boolean; will_stage?: boolean;
  parent_code?: string; service_name?: string; variant_title?: string; sheet_payable: string | null;
  check: { with_max: string; without: string; taxable: string; gst: string } | null;
  old_price?: { pricing_mode: string; price: string; payable: string | null }; new_price?: { pricing_mode: string; price: string | null; payable_without_redemption: string | null; payable_with_max_redemption: string | null };
}
export interface ImportSummary { total: number; file_errors: string[]; new_services: number; new_variants: number; updates: number; unchanged: number; enquiry_only: number; invalid: number; duplicates: number; with_warnings: number; staged_for_publish: number; previously_committed_batch?: number; }

export const listMaster = async (params: Record<string, string | number | undefined>) => (await api.get<{ data: PageData<MasterRow> }>(`${masterApi}/services`, { params })).data.data;
export const getMasterService = async (id: number | string) => (await api.get<{ data: ServiceDetail }>(`${masterApi}/services/${id}`)).data.data;
export const masterCategories = async () => (await api.get<{ data: { id: number; name: string; service_scope: string | null; status: number }[] }>(`${masterApi}/categories`)).data.data;
export const previewPricing = async (body: Record<string, unknown>) => (await api.post<{ data: PreviewResult }>(`${masterApi}/pricing/preview`, body)).data.data;
export const publicationAction = async (id: number, action: 'publish' | 'unpublish' | 'archive' | 'discard-staged', body: Record<string, unknown>) => (await api.post(`${masterApi}/services/${id}/${action}`, body)).data.data;
export async function downloadFile(path: string, fileName: string) {
  const response = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a'); link.href = url; link.download = fileName; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const modeLabel: Record<PricingMode, string> = { legacy: 'Legacy (GST incl.)', fixed_price: 'Fixed + GST', enquiry_only: 'Enquiry only' };
export const feeLabel = (type?: FeeType, amount?: string | null) => type === 'fixed' ? amount ?? '—' : type === 'at_actual' ? 'At actual' : type === 'enquiry' ? 'On enquiry' : type === 'none' ? 'Nil' : '—';
