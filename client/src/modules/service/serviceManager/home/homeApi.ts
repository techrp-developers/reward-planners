import { api } from '../../../../common/api/api';
import { workspaceApi } from '../shared/workspaceApi';

export const homeApi = `${workspaceApi}/home`;
export type ItemType = 'banner' | 'category' | 'service' | 'variant' | 'bundle' | 'campaign';
export type SourceType = 'manual' | 'auto_ranked' | 'cms' | 'all_active';
export interface SectionDef { label: string; renderer: string; placement: 'home' | 'other'; legacy?: boolean; item_types: ItemType[]; sources: SourceType[]; max_items: number; default_max?: number; columns?: number; column_options?: number[]; aspect_ratio?: string; image_hint?: string; cms_zone?: string; }
export interface HomeItem {
  id?: number; item_type: ItemType; service_id?: number | null; variant_id?: number | null; category_id?: number | null; bundle_id?: number | null; banner_id?: number | null; campaign_id?: number | null;
  display_name?: string | null; subtitle?: string | null; image_url?: string | null; background_color?: string | null; background_config?: Record<string, unknown> | null; cta_text?: string | null;
  is_active: number; start_at?: string | null; end_at?: string | null; sort_order?: number;
  /** Dashboard-only label (not stored). */ _label?: string;
}
export interface SeeAllTarget { type: string; section_key?: string; category_id?: number; service_ids?: number[]; url?: string; }
export interface HomeSection {
  id?: number; section_key: string; title: string; subtitle?: string | null; is_active: number; sort_order: number; source_type: SourceType;
  max_items?: number | null; show_see_all: number; see_all_target?: SeeAllTarget | null; start_at?: string | null; end_at?: string | null;
  layout_config?: { columns?: number; days?: number; limit?: number; order_statuses?: string[]; excluded_service_ids?: number[] } | null; items: HomeItem[];
}
export interface Snapshot { sections: HomeSection[]; }
export interface HomeConfig {
  registry: Record<string, SectionDef>; destinations: string[]; order_statuses: string[];
  published: { id: number; version_no: number; published_at: string; snapshot: Snapshot } | null;
  draft: { id: number; token: string; updated_at: string; snapshot: Snapshot } | null;
  /** What the app shows today; sent only while no layout has been published. */
  baseline?: Snapshot | null;
}
export interface PreviewSection { section_key: string; renderer: string; title: string; subtitle?: string | null; columns?: number | null; see_all: { enabled: boolean; total_items?: number }; items?: PreviewItem[]; content?: Record<string, unknown>; }
export interface PreviewItem { item_type: string; title: string; subtitle?: string | null; image_url?: string | null; icon_url?: string | null; background_color?: string | null; cta_label?: string | null; label?: string | null; pricing?: { enquiry_only?: boolean; payable?: string; regular_payable?: string; discount_percent?: number | null; payable_with_max_redemption?: string; from_price?: string; individual_total?: string | null; reward_gain?: string | null; has_additional_fees?: boolean }; service_count?: number; }
export interface PreviewResult { state: string; version_no: number | null; sections: PreviewSection[]; skipped: { section_key: string; reason: string; item?: unknown }[]; errors: string[]; warnings: string[]; }
export interface Banner { id: number; title: string; subtitle: string | null; image_url: string; image_public_url: string; cta_label: string | null; redirect_type: string; redirect_id: number | null; redirect_ids: number[] | null; redirect_url: string | null; sort_order: number; is_active: number; publication_status: 'draft' | 'published' | 'archived'; start_at: string | null; end_at: string | null; text_in_artwork: number; destination_valid: boolean; live: boolean; placements: number; updated_at: string; updated_by_name: string | null; }
export interface PickerRow { id: number; name?: string; title?: string; variant_code?: string | null; variant_name?: string; service_code?: string | null; image_url?: string | null; icon_url?: string | null; category_name?: string | null; live?: boolean; status?: number | string; publication_status?: string; type?: string; display_type?: string; }

export const getHomeConfig = async () => (await api.get<{ data: HomeConfig }>(`${homeApi}/config`)).data.data;
export const saveHomeDraft = async (snapshot: Snapshot, token?: string, reason?: string) => (await api.put<{ data: { id: number; token: string; snapshot: Snapshot } }>(`${homeApi}/draft`, { snapshot, token, reason })).data.data;
export const validateHomeDraft = async () => (await api.post<{ data: { errors: string[]; warnings: string[] } }>(`${homeApi}/draft/validate`)).data.data;
export const publishHome = async (reason: string, token?: string) => (await api.post<{ data: { version_no: number; warnings: string[] } }>(`${homeApi}/publish`, { reason, token })).data.data;
export const discardHomeDraft = async (reason: string) => (await api.post(`${homeApi}/draft/discard`, { reason })).data.data;
export const previewHome = async (state: 'draft' | 'published') => (await api.get<{ data: PreviewResult }>(`${homeApi}/preview`, { params: { state } })).data.data;
export const homeVersions = async () => (await api.get<{ data: { rows: { id: number; version_no: number; state: string; note: string | null; published_at: string; published_by_name: string | null; summary: { sections: { key: string; active: number; items: number }[] } }[] } }>(`${homeApi}/versions`, { params: { limit: 50 } })).data.data.rows;
export const restoreHomeVersion = async (id: number, reason: string, replaceDraft: boolean) => (await api.post(`${homeApi}/versions/${id}/restore`, { reason, replace_draft: replaceDraft })).data.data;
export const searchHome = async (kind: 'services' | 'variants' | 'categories' | 'bundles' | 'campaigns', params: Record<string, string | number>) => (await api.get<{ data: PickerRow[] }>(`${homeApi}/search/${kind}`, { params })).data.data;
export const listBanners = async (status?: string) => (await api.get<{ data: Banner[] }>(`${homeApi}/banners`, { params: { status } })).data.data;
export const uploadHomeMedia = async (file: File, kind: 'icon' | 'artwork' | 'banner') => { const body = new FormData(); body.set('image', file); body.set('kind', kind); return (await api.post<{ data: { path: string; url: string } }>(`${homeApi}/media`, body)).data.data; };
export const cmsContent = async () => (await api.get<{ data: { entries: { content_id: number; zone: string; title: string; is_published: number; start_at: string | null; end_at: string | null; images: number; created_by_name: string | null; updated_at: string }[]; resolved_content_ids: Record<string, number | null> } }>(`${homeApi}/cms`)).data.data;
export const assetPreview = (path?: string | null) => !path ? undefined : /^https:\/\//.test(path) ? path : `https://cdn.rewardplanners.com/${path}`;
