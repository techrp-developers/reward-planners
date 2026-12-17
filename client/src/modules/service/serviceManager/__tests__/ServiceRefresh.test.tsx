import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { api } from '../../../../common/api/api';
import { ServiceRefreshScope } from '../shared/ServiceRefreshScope';
import { changedServiceReads, useServiceRead, useServiceSnapshot, type ServiceReadGroup } from '../shared/serviceRefresh';
import { RefreshStatus } from '../shared/WorkspaceUI';

/**
 * The refresh layer runs against the real axios instance; only the network adapter is fake,
 * so the interceptor that turns confirmed saves into targeted cache invalidation is exercised.
 */
type Reply = { status: number; data: unknown };
let reply: (config: InternalAxiosRequestConfig) => Reply | Promise<Reply>;
const calls: string[] = [];
const adapter: AxiosAdapter = async config => {
  calls.push(`${config.method} ${config.url}`);
  const { status, data } = await reply(config as InternalAxiosRequestConfig);
  const response = { data, status, statusText: '', headers: {}, config: config as InternalAxiosRequestConfig };
  if (status >= 400) throw new AxiosError(`Request failed with ${status}`, 'ERR_BAD_RESPONSE', config as InternalAxiosRequestConfig, null, response);
  return response;
};
const originalAdapter = api.defaults.adapter;
const posted: unknown[] = [];
class FakeChannel { onmessage: ((event: { data: unknown }) => void) | null = null; postMessage(data: unknown) { posted.push(data); } close() {} }
const gets = (url: string) => calls.filter(call => call === `get ${url}`).length;

beforeEach(() => {
  calls.length = 0; posted.length = 0;
  api.defaults.adapter = adapter;
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  focusManager.setFocused(true);
});
afterEach(() => {
  cleanup();
  api.defaults.adapter = originalAdapter;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

function Reader({ group, url, serviceId, poll, label = group }: { group: ServiceReadGroup; url: string; serviceId?: number; poll?: number; label?: string }) {
  const query = useServiceRead(group, url, async signal => (await api.get<{ data: string }>(url, { signal })).data.data, { serviceId, poll });
  return <section aria-label={label}>
    <p>{label}: {query.data ?? 'loading'}</p>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void query.refetch()} />
  </section>;
}
const mount = (children: React.ReactNode, client = new QueryClient()) => ({ client, ...render(<QueryClientProvider client={client}><ServiceRefreshScope userId={7}>{children}</ServiceRefreshScope></QueryClientProvider>) });
const ok = (data: unknown): Reply => ({ status: 200, data: { success: true, data } });

describe('which reads a confirmed change refreshes', () => {
  const groups = (url: string, method = 'post', body?: unknown, data: unknown = { success: true, data: {} }) => changedServiceReads(url, method, body, data).map(change => `${change.group}${change.serviceId ? `#${change.serviceId}` : ''}`);
  it('service creation refreshes Service Master, category counts and the overview', () => {
    expect(groups('/v1/service-manager/catalog/services', 'post', undefined, { success: true, data: { id: 9 } })).toEqual(expect.arrayContaining(['master', 'categories', 'overview', 'service#9']));
  });
  it('a category update refreshes category selectors and category-filtered listings', () => {
    expect(groups('/v1/service-manager/catalog/categories/3', 'patch')).toEqual(['categories', 'master', 'catalogue', 'overview', 'activity']);
  });
  it('a variant or pricing change refreshes only its own service, plus history', () => {
    const variantBody = new FormData(); variantBody.set('service_id', '4');
    expect(groups('/v1/service-manager/catalog/variants/8', 'patch', variantBody)).toEqual(expect.arrayContaining(['service#4', 'content#4', 'pricing#4', 'master']));
    expect(groups('/v1/service-manager/master/variants/8/pricing', 'patch', undefined, { success: true, data: { service_id: 4 } })).toEqual(['master', 'history', 'activity', 'service#4', 'pricing#4']);
  });
  it('content, documents and booking forms refresh their service; publication refreshes listings', () => {
    expect(groups('/v1/service-manager/master/services/4/content/faq', 'put')).toEqual(['content#4', 'service#4', 'master', 'activity']);
    expect(groups('/v1/service-manager/master/services/4/content/faq/reset')).toEqual(['content#4', 'service#4', 'master', 'activity']);
    expect(groups('/v1/service-manager/master/services/4/documents/publish')).toEqual(['documents#4', 'content#4', 'booking#4', 'activity']);
    expect(groups('/v1/service-manager/master/services/4/booking-form/draft', 'put')).toEqual(['booking#4', 'documents#4', 'activity']);
    expect(groups('/v1/service-manager/master/services/4/publish')).toEqual(expect.arrayContaining(['service#4', 'master', 'catalogue', 'overview']));
    expect(groups('/v1/service-manager/home/publish')).toEqual(['home']);
  });
  it('previews, validation, reads, failures and other CRM modules refresh nothing', () => {
    expect(groups('/v1/service-manager/master/pricing/preview')).toEqual([]);
    expect(groups('/v1/service-manager/master/services/4/documents/preview')).toEqual([]);
    expect(groups('/v1/service-manager/home/draft/validate')).toEqual([]);
    expect(groups('/v1/service-manager/master/import/validate')).toEqual([]);
    expect(groups('/v1/service-manager/master/services', 'get')).toEqual([]);
    expect(groups('/v1/service-manager/catalog/services', 'post', undefined, { success: false })).toEqual([]);
    expect(groups('/v1/products/7', 'patch')).toEqual([]);
    expect(groups('/v1/wallet/credit')).toEqual([]);
  });
  it('operations actions refresh their tables and the overview', () => {
    expect(groups('/v1/service-orders/status/5', 'put')).toEqual(['orders', 'overview', 'unpaid']);
    expect(groups('/v1/service-enquiry/5/status', 'put')).toEqual(['enquiries', 'overview']);
    expect(groups('/order/approve-service-cancellation/5')).toEqual(['orders', 'cancellations', 'unpaid', 'overview']);
    expect(groups('/admin/essential/clean-and-restoration/enquiries/abc/status', 'patch')).toEqual(['cleanAndRestoration']);
  });
});

describe('ServiceRefreshScope', () => {
  it('refreshes Service Master after a confirmed create, tells other tabs, and leaves unrelated tables alone', async () => {
    let version = 1;
    reply = config => config.method === 'post' ? ok({ id: 9 }) : ok(`${config.url === '/v1/service-manager/master/services' ? 'services' : 'orders'} v${version}`);
    mount(<><Reader group="master" url="/v1/service-manager/master/services" /><Reader group="orders" url="/v1/service-orders/admin-orders" /></>);
    await screen.findByText('master: services v1');
    await screen.findByText('orders: orders v1');
    version = 2;
    await act(async () => { await api.post('/v1/service-manager/catalog/services', { name: 'New' }); });
    await screen.findByText('master: services v2');
    expect(gets('/v1/service-manager/master/services')).toBe(2);
    expect(gets('/v1/service-orders/admin-orders')).toBe(1);
    expect(posted).toEqual([expect.arrayContaining([{ group: 'master' }, { group: 'categories' }])]);
    // Only group names cross tabs — never customer or financial data.
    expect(JSON.stringify(posted)).not.toContain('New');
  });

  it('a failed save refreshes nothing and is reported to the caller', async () => {
    reply = config => config.method === 'post' ? { status: 409, data: { success: false, message: 'Version conflict' } } : ok('services v1');
    mount(<Reader group="master" url="/v1/service-manager/master/services" />);
    await screen.findByText('master: services v1');
    await expect(api.post('/v1/service-manager/catalog/services', {})).rejects.toThrow('409');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(gets('/v1/service-manager/master/services')).toBe(1);
    expect(posted).toEqual([]);
  });

  it('a pricing save refreshes the edited service only', async () => {
    let version = 1;
    reply = config => config.method === 'patch' ? ok({ service_id: 1, version: 'v2' }) : ok(`${config.url} v${version}`);
    mount(<><Reader group="service" serviceId={1} url="/service/1" label="one" /><Reader group="service" serviceId={2} url="/service/2" label="two" /></>);
    await screen.findByText('one: /service/1 v1');
    await screen.findByText('two: /service/2 v1');
    version = 2;
    await act(async () => { await api.patch('/v1/service-manager/master/variants/8/pricing', { price: '100' }); });
    await screen.findByText('one: /service/1 v2');
    expect(screen.getByText('two: /service/2 v1')).toBeTruthy();
    expect(gets('/service/2')).toBe(1);
  });

  it('a change broadcast by another tab refreshes the matching reads here', async () => {
    let version = 1;
    const channels: FakeChannel[] = [];
    vi.stubGlobal('BroadcastChannel', class extends FakeChannel { constructor() { super(); channels.push(this); } });
    reply = () => ok(`v${version}`);
    mount(<Reader group="content" serviceId={4} url="/content/4" label="content" />);
    await screen.findByText('content: v1');
    version = 2;
    act(() => channels.at(-1)!.onmessage!({ data: [{ group: 'content', serviceId: 4 }] }));
    await screen.findByText('content: v2');
  });

  it('polls only while the tab is visible, refreshes stale data on return and stops after unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let version = 1;
    reply = () => ok(`v${version}`);
    const view = mount(<Reader group="orders" url="/orders" poll={30_000} label="orders" />);
    await screen.findByText('orders: v1');
    version = 2;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await screen.findByText('orders: v2');
    expect(gets('/orders')).toBe(2);

    act(() => focusManager.setFocused(false));
    version = 3;
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect(gets('/orders')).toBe(2);
    expect(screen.getByText('orders: v2')).toBeTruthy();

    act(() => focusManager.setFocused(true));
    await screen.findByText('orders: v3');
    expect(gets('/orders')).toBe(3);

    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(gets('/orders')).toBe(3);
  });

  it('a background failure keeps the last data with a retry; access errors stop polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let next: Reply = ok('v1');
    reply = () => next;
    mount(<Reader group="unpaid" url="/unpaid" poll={30_000} label="unpaid" />);
    await screen.findByText('unpaid: v1');
    expect(screen.getByText(/Up to date · Last synced/)).toBeTruthy();

    next = { status: 500, data: { message: 'Database unavailable' } };
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await screen.findByText(/Refresh failed. Showing data last synced/);
    expect(screen.getByText('unpaid: v1')).toBeTruthy();

    next = ok('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('unpaid: v2');

    next = { status: 403, data: { message: 'Forbidden' } };
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await screen.findByText(/Refresh failed/);
    const afterForbidden = gets('/unpaid');
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(gets('/unpaid')).toBe(afterForbidden);
    expect(screen.getByText('unpaid: v2')).toBeTruthy();
  });

  it('an older response never replaces the data for the newer request', async () => {
    let releaseOld: (value: Reply) => void = () => {};
    reply = config => config.url === '/search/old' ? new Promise<Reply>(resolve => { releaseOld = resolve; }) : ok('new results');
    function Search() {
      const [term, setTerm] = useState('old');
      const query = useServiceRead('master', term, async signal => (await api.get<{ data: string }>(`/search/${term}`, { signal })).data.data, { keepPrevious: true });
      return <><button onClick={() => setTerm('new')}>Search new</button><p>{query.data ?? 'loading'}</p></>;
    }
    mount(<Search />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Search new' }));
    await screen.findByText('new results');
    await act(async () => { releaseOld(ok('old results')); await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(screen.getByText('new results')).toBeTruthy();
    expect(screen.queryByText('old results')).toBeNull();
  });

  it('keeps the cache through a StrictMode remount and clears it when the workspace unmounts (sign-out)', async () => {
    reply = () => ok('v1');
    const client = new QueryClient();
    const view = render(<StrictMode><QueryClientProvider client={client}><ServiceRefreshScope userId={7}><Reader group="master" url="/master" label="master" /></ServiceRefreshScope></QueryClientProvider></StrictMode>);
    await screen.findByText('master: v1');
    await act(async () => { await Promise.resolve(); });
    expect(client.getQueryCache().findAll({ queryKey: ['service-manager', 7] })).toHaveLength(1);
    view.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(client.getQueryCache().findAll({ queryKey: ['service-manager', 7] })).toHaveLength(0);
    // Interceptors are removed with the scope: later saves trigger no refresh or broadcast.
    reply = () => ok({});
    await api.post('/v1/service-manager/catalog/services', {});
    expect(posted).toEqual([]);
  });
});

describe('useServiceSnapshot', () => {
  it('keeps the values a dirty form was opened with and follows the server again once clean', () => {
    function Form({ latest, dirty }: { latest: string; dirty: boolean }) { return <p>{useServiceSnapshot(latest, dirty)}</p>; }
    const view = render(<Form latest="v1" dirty={false} />);
    view.rerender(<Form latest="v1" dirty />);
    view.rerender(<Form latest="v2" dirty />);
    expect(screen.getByText('v1')).toBeTruthy();
    view.rerender(<Form latest="v2" dirty={false} />);
    expect(screen.getByText('v2')).toBeTruthy();
  });
});
