import { createContext, useContext, useEffect, useState } from 'react';
import { keepPreviousData, QueryClient, useQuery } from '@tanstack/react-query';
import axios from 'axios';

const interval = (value: string | undefined, fallback: number) => {
  const ms = Number(value);
  return Number.isFinite(ms) && ms >= 10_000 ? ms : fallback;
};
export const overviewInterval = interval(import.meta.env.VITE_SERVICE_OVERVIEW_REFRESH_MS, 60_000);
export const operationsInterval = interval(import.meta.env.VITE_SERVICE_OPERATIONS_REFRESH_MS, 30_000);
export const serviceNamespace = 'service-manager';
export const ServiceRefreshContext = createContext<{ client: QueryClient; userId: number } | null>(null);

export type ServiceReadGroup = 'overview' | 'categories' | 'catalogue' | 'master' | 'service' | 'content' | 'pricing'
  | 'documents' | 'booking' | 'history' | 'activity' | 'home' | 'banners' | 'orders' | 'enquiries' | 'cancellations' | 'unpaid' | 'cleanAndRestoration';
export type ServiceChange = { group: ServiceReadGroup; serviceId?: number };

const isClientError = (error: unknown) => axios.isAxiosError(error) && Boolean(error.response)
  && error.response!.status >= 400 && error.response!.status < 500 && error.response!.status !== 429;

export function useServiceRead<T>(
  group: ServiceReadGroup, params: unknown, read: (signal?: AbortSignal) => Promise<T>,
  options: { enabled?: boolean; serviceId?: number; poll?: number; staleTime?: number; keepPrevious?: boolean } = {},
) {
  const scope = useContext(ServiceRefreshContext);
  const [standalone] = useState(() => scope ? null : new QueryClient());
  const result = useQuery({
    queryKey: [serviceNamespace, scope?.userId ?? 'standalone', group, options.serviceId ?? null, params],
    // Reading context.signal makes TanStack abort the request when its last observer leaves
    // (including the StrictMode remount in development). Only hand it to readers that accept it.
    queryFn: context => read(scope && read.length > 0 ? context.signal : undefined),
    enabled: options.enabled,
    // Lists keep showing their current rows while a new page, filter or search loads.
    placeholderData: options.keepPrevious ? keepPreviousData : undefined,
    staleTime: options.staleTime ?? 15_000,
    gcTime: scope ? 5 * 60_000 : 0,
    // A 4xx answer (bad id, not found, forbidden) will not change by asking again; transient failures still refetch.
    refetchOnWindowFocus: query => Boolean(scope) && !isClientError(query.state.error),
    refetchOnReconnect: query => Boolean(scope) && !isClientError(query.state.error),
    refetchIntervalInBackground: false,
    refetchInterval: scope && options.poll ? query => {
      const status = axios.isAxiosError(query.state.error) ? query.state.error.response?.status : undefined;
      if (status && status < 500 && status !== 429) return false;
      return options.poll! * (query.state.error ? 2 : 1);
    } : false,
    retry: (count, error) => Boolean(scope) && count < 2 && axios.isAxiosError(error) && (
      !error.response || error.response.status === 429 || error.response.status >= 502
    ),
    retryDelay: attempt => Math.min(1_000 * 2 ** attempt, 8_000),
  }, scope?.client ?? standalone!);
  return result;
}

export function useDebouncedServiceSearch(value: string) {
  const [search, setSearch] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(value), 350);
    return () => window.clearTimeout(timer);
  }, [value]);
  return search;
}

/** Editors keep their last applied server snapshot and concurrency token while dirty. */
export function useServiceSnapshot<T>(latest: T | undefined, dirty: boolean) {
  const [snapshot, setSnapshot] = useState(latest);
  if (!dirty && latest !== snapshot) setSnapshot(latest);
  return dirty ? snapshot : latest;
}

export function changedServiceReads(url: string, method: string, body: unknown, response: unknown): ServiceChange[] {
  if (!['post', 'patch', 'put', 'delete'].includes(method)) return [];
  const path = url.split('?')[0].replace(/^.*?\/v1\//, '');
  const parts = path.split('/');
  const [module, area, resource, id, action] = parts;
  const groups = (...values: ServiceReadGroup[]): ServiceChange[] => values.map(group => ({ group }));
  const byService = (serviceId: number | undefined, ...values: ServiceReadGroup[]): ServiceChange[] =>
    values.map(group => ({ group, serviceId: serviceId || undefined }));
  const result = response && typeof response === 'object' ? response as Record<string, unknown> : {};
  const saved = result.data && typeof result.data === 'object' ? result.data as Record<string, unknown> : {};
  if (result.success === false) return [];
  if (path.startsWith('/admin/essential/clean-and-restoration/enquiries')) return groups('cleanAndRestoration');
  if (/^\/order\/[^/]*(cancel|refund)/.test(path)) return groups('orders', 'cancellations', 'unpaid', 'overview');
  if (module === 'service-enquiry') return groups('enquiries', 'overview');
  if (module === 'service-orders') return groups('orders', 'overview', 'unpaid');
  if (module.includes('cancellation')) return groups('cancellations', 'orders', 'overview', 'unpaid');
  if (module.includes('cleaning') || module.includes('resto')) return groups('cleanAndRestoration');
  if (module !== 'service-manager') return [];
  if (area === 'home') {
    if (['media', 'preview'].includes(resource) || id === 'validate') return [];
    return resource === 'banners' ? groups('banners', 'home') : groups('home');
  }
  if (area === 'unpaid-orders' && id !== 'check' && action !== 'check') return groups('unpaid', 'orders', 'overview', 'activity');
  if (area === 'catalog' || area === 'classification') {
    if (resource === 'categories') return groups('categories', 'master', 'catalogue', 'overview', 'activity');
    const input = typeof body === 'string' ? parseBody(body) : body;
    const serviceId = resource === 'services' ? Number(id || saved.id) : Number(saved.service_id || (
      input instanceof FormData ? input.get('service_id') : (input as Record<string, unknown> | undefined)?.service_id
    ));
    return [
      ...groups('master', 'catalogue', 'overview', 'activity'),
      ...(resource === 'services' ? groups('categories') : []),
      ...byService(serviceId, 'service', 'content', 'pricing'),
    ];
  }
  if (area !== 'master') return area === 'orders' || area === 'enquiries' || area === 'cancellations'
    ? groups(area, 'overview', 'activity') : [];
  if (resource === 'import') return action === 'commit'
    ? groups('categories', 'catalogue', 'master', 'service', 'pricing', 'history', 'content', 'documents', 'booking', 'overview', 'activity') : [];
  if (resource === 'variants' && action === 'pricing') {
    return [...groups('master', 'history', 'activity'), ...byService(Number(saved.service_id), 'service', 'pricing')];
  }
  if (resource === 'documents') return groups('documents', 'booking', 'content', 'activity');
  if (resource !== 'services') return [];
  const serviceId = Number(id);
  if (action === 'content') return [...byService(serviceId, 'content', 'service'), ...groups('master', 'activity')];
  if (action === 'booking-form') return [...byService(serviceId, 'booking', 'documents'), ...groups('activity')];
  if (action === 'enquiry-form') return [...byService(serviceId, 'service'), ...groups('activity')];
  if (action === 'documents') {
    if (parts[5] === 'preview') return [];
    return [...byService(serviceId, 'documents', 'content', 'booking'), ...groups('activity')];
  }
  return [...byService(serviceId, 'service', 'pricing'), ...groups('master', 'catalogue', 'categories', 'history', 'activity', 'overview')];
}

function parseBody(value: string) {
  try { return JSON.parse(value) as unknown; } catch { return undefined; }
}

export function invalidateServiceReads(client: QueryClient, userId: number, changes: ServiceChange[]) {
  if (!changes.length) return Promise.resolve();
  return client.invalidateQueries({
    queryKey: [serviceNamespace, userId],
    predicate: query => changes.some(change => query.queryKey[2] === change.group
      && (change.serviceId === undefined || query.queryKey[3] === change.serviceId)),
  });
}
