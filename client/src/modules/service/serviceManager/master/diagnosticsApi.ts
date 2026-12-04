import { api } from '../../../../common/api/api';
import { workspaceApi } from '../shared/workspaceApi';

export interface SupportContact {
  id: number; scope: 'default' | 'category' | 'service'; scope_id: number | null; scope_name: string | null;
  heading: string; message: string | null; call_number: string | null; whatsapp_number: string | null; email: string | null; working_hours: string | null;
  is_active: number; approval_status: 'draft' | 'approved'; updated_by_name: string | null; approved_by_name: string | null; approved_at: string | null; updated_at?: string | null;
}
export interface SupportList { contacts: SupportContact[]; company_contact: { email: string | null; phone: string | null } | null; }
export interface TrustClaim {
  id: number; scope: 'default' | 'category' | 'service'; scope_id: number | null; scope_name: string | null; label: string; value: string; evidence: string;
  status: 'draft' | 'approved' | 'rejected' | 'retired'; expires_at: string | null; sort_order: number; approved_by_name: string | null; approved_at: string | null; updated_by_name: string | null;
}
export interface PricingSurface { surface: string; endpoint: string; amount: string | null; status: 'match' | 'mismatch' | 'missing' | 'not_compared'; note?: string | null; legacy_price?: number | string | null; mrp?: string | number | null; rp_price?: string | null; rp_redeem_coins?: number; mismatched_fields?: string[]; original_price?: string | number | null; }
export interface PricingAudit {
  variant: { id: number; title: string; service_id: number; service_name: string }; expected_payable: string | null; result: 'match' | 'mismatch';
  campaign: { content_id: number | null; campaign_id: number | null; offer_payable: string; regular_payable: string; discount_percent: number | null } | null;
  breakdown: Record<string, string | number | boolean | null> | null;
  rewards: Record<string, string | number | boolean | null> | null;
  wallet_capabilities: { settlement_enabled: boolean; redemption_enabled: boolean; earning_enabled: boolean; unavailable_reason: string | null };
  expected_display?: { mrp: string | null; rp_price: string | null; rp_redeem_coins: number };
  surfaces: PricingSurface[]; note: string;
}
export interface ContentFinding {
  type: string; severity: 'likely_duplicate' | 'review' | 'info'; service_id: number; service_name: string | null; note: string; text?: string; count?: number;
  variant_ids?: number[]; variant_titles?: (string | null)[]; section_ids?: number[]; document_keys?: string[]; section?: string;
}
export interface ContentReport { generated_at: string; services: number; summary: Record<string, number>; policy: string; findings: ContentFinding[]; }

const unwrap = <T,>(response: { data: { data: T } }) => response.data.data;
export const supportTrust = {
  support: async () => unwrap<SupportList>(await api.get(`${workspaceApi}/support-contacts`)),
  saveSupport: async (body: Record<string, unknown>) => unwrap<SupportContact>(await api.put(`${workspaceApi}/support-contacts`, body)),
  approveSupport: async (id: number, reason: string) => unwrap(await api.post(`${workspaceApi}/support-contacts/${id}/approve`, { reason })),
  claims: async () => unwrap<TrustClaim[]>(await api.get(`${workspaceApi}/trust-claims`)),
  saveClaim: async (id: number | null, body: Record<string, unknown>) => unwrap(id ? await api.patch(`${workspaceApi}/trust-claims/${id}`, body) : await api.post(`${workspaceApi}/trust-claims`, body)),
  reviewClaim: async (id: number, decision: 'approve' | 'reject' | 'retire', reason: string) => unwrap(await api.post(`${workspaceApi}/trust-claims/${id}/${decision}`, { reason })),
};
export const diagnostics = {
  pricing: async (variantId: number) => unwrap<PricingAudit>(await api.get(`${workspaceApi}/diagnostics/pricing`, { params: { variant_id: variantId } })),
  content: async (serviceId?: number) => unwrap<ContentReport>(await api.get(`${workspaceApi}/diagnostics/content-duplicates`, { params: { service_id: serviceId } })),
};
