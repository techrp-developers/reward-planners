import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mockApi = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: mockApi }));
import ServiceMasterEditor from '../master/ServiceMasterEditor';
import ServiceMasterPage from '../master/ServiceMasterPage';
import PricingHistoryPage from '../master/PricingHistoryPage';
import LegacyMasterRoute from '../master/LegacyMasterRoute';
import { getMasterService, InvalidServiceIdError } from '../master/masterApi';
import { parseServiceId, serviceMasterPath } from '../shared/serviceId';

const detailCalls = () => mockApi.get.mock.calls.filter(([url]) => /\/master\/services\/[^/?]+$/.test(String(url)));
const respond = (url: string) => {
  if (url.endsWith('/master/categories') || url.includes('/categories')) return Promise.resolve({ data: { data: [] } });
  if (url.includes('reward-rules/capabilities')) return Promise.resolve({ data: { data: {} } });
  return Promise.resolve({ data: { data: { rows: [], total: 0 } } });
};
beforeEach(() => { mockApi.get.mockReset(); mockApi.get.mockImplementation(respond); });
afterEach(cleanup);
const editorAt = (path: string, strict = false) => {
  const tree = <MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/service/master/new" element={<ServiceMasterEditor />} />
    <Route path="/service/master/:serviceId" element={<ServiceMasterEditor />} />
  </Routes></MemoryRouter>;
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
};

describe('service id validation', () => {
  it('accepts only positive safe decimal integers', () => {
    expect(parseServiceId('12')).toBe(12);
    expect(parseServiceId(7)).toBe(7);
    for (const bad of ['0', '-1', '', 'abc', 'undefined', 'null', '1.5', '01', '1e3', ' 4', '9007199254740993', undefined, null, 0, -3, 2.5, NaN]) {
      expect(parseServiceId(bad), String(bad)).toBeNull();
    }
    expect(serviceMasterPath(0)).toBeNull();
    expect(serviceMasterPath(undefined)).toBeNull();
    expect(serviceMasterPath(9, '?section=pricing')).toBe('/service/master/9?section=pricing');
  });
  it('getMasterService rejects invalid ids locally without an HTTP request', async () => {
    for (const bad of [0, '0', undefined, null, 'x', -1, 1.5, '9007199254740993']) {
      await expect(getMasterService(bad)).rejects.toBeInstanceOf(InvalidServiceIdError);
    }
    expect(mockApi.get).not.toHaveBeenCalled();
  });
});

describe('Service Master editor routes', () => {
  it('Create route makes no existing-service detail request', async () => {
    editorAt('/service/master/new');
    expect(await screen.findByText('Add service')).toBeTruthy();
    expect(detailCalls()).toHaveLength(0);
  });
  it.each(['0', '-4', 'undefined', 'null', 'abc', '1.5', '9007199254740993'])('invalid id %s makes no request, shows a clear error and is not Create mode', async bad => {
    editorAt(`/service/master/${bad}`);
    expect(await screen.findByText('Invalid service. Please select a valid service from Service Master.')).toBeTruthy();
    expect(screen.queryByText('Add service')).toBeNull();
    expect(screen.getByRole('link', { name: /Back to Service Master/ }).getAttribute('href')).toBe('/service/master');
    expect(detailCalls()).toHaveLength(0);
  });
  it('invalid route under React Strict Mode still sends no detail request', async () => {
    editorAt('/service/master/0', true);
    await screen.findByText('Invalid service. Please select a valid service from Service Master.');
    expect(detailCalls()).toHaveLength(0);
  });
  it('a valid id requests exactly that service', async () => {
    mockApi.get.mockImplementation((url: string) => /\/master\/services\/42$/.test(url) ? new Promise(() => {}) : respond(url));
    editorAt('/service/master/42');
    await vi.waitFor(() => expect(detailCalls()).toHaveLength(1));
    expect(detailCalls()[0][0]).toMatch(/\/master\/services\/42$/);
  });
  it('a 404 for a valid id shows "Service not found." and is not retried', async () => {
    const err = Object.assign(new Error('nf'), { isAxiosError: true, response: { status: 404, data: { message: 'x' } } });
    mockApi.get.mockImplementation((url: string) => /\/master\/services\/42$/.test(url) ? Promise.reject(err) : respond(url));
    editorAt('/service/master/42');
    expect(await screen.findByText('Service not found.')).toBeTruthy();
    expect(detailCalls()).toHaveLength(1);
  });
});

describe('navigation links never carry an invalid service id', () => {
  it('Service Master list links use the service id', async () => {
    mockApi.get.mockImplementation((url: string) => url.endsWith('/master/services')
      ? Promise.resolve({ data: { data: { rows: [{ id: 5, name: 'GST Filing', variant_count: 2, pricing_mode: 'fixed_price', price_from: '100', publication_status: 'draft', has_staging: 0, has_description: 1 }, { name: 'Broken row', variant_count: 0, pricing_mode: 'fixed_price', publication_status: 'draft' }], total: 2 } } })
      : respond(url));
    render(<MemoryRouter><ServiceMasterPage /></MemoryRouter>);
    const link = await screen.findByRole('link', { name: 'GST Filing' });
    expect(link.getAttribute('href')).toBe('/service/master/5');
    expect(screen.queryByRole('link', { name: 'Broken row' })).toBeNull();
  });
  it('pricing history links use the parent service id, not the history or variant id', async () => {
    mockApi.get.mockImplementation((url: string) => url.includes('pricing-history')
      ? Promise.resolve({ data: { data: { rows: [{ id: 900, service_id: 8, service_name: 'Passport', variant_id: 77, variant_title: 'Fast', variant_code: 'P1', pricing_version: 2, source: 'manual', change_reason: 'r', actor_name: 'a', created_at: '2026-01-01 00:00:00', old_pricing: {}, new_pricing: {} }, { id: 901, service_id: null, service_name: 'Orphan', variant_id: 78, variant_title: null, variant_code: null, pricing_version: 1, source: 'manual', change_reason: 'r', actor_name: 'a', created_at: '2026-01-01 00:00:00', old_pricing: {}, new_pricing: {} }], total: 2 } } })
      : respond(url));
    render(<MemoryRouter><PricingHistoryPage /></MemoryRouter>);
    expect((await screen.findByRole('link', { name: 'Passport' })).getAttribute('href')).toBe('/service/master/8');
    expect(screen.queryByRole('link', { name: 'Orphan' })).toBeNull();
  });
  it('legacy variant route resolves the parent service id and never confuses it with the variant id', async () => {
    mockApi.get.mockImplementation((url: string) => url.includes('/catalog/variants')
      ? Promise.resolve({ data: { data: { rows: [{ id: 77, service_id: 8 }], total: 1 } } }) : respond(url));
    render(<MemoryRouter initialEntries={['/service/catalog/variants/77']}><Routes>
      <Route path="/service/catalog/variants/:id?" element={<LegacyMasterRoute section="variants" />} />
      <Route path="/service/master/:serviceId" element={<div>EDITOR</div>} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText('EDITOR')).toBeTruthy();
  });
  it('legacy route with an invalid service_id falls back to the list, not /service/master/0', async () => {
    render(<MemoryRouter initialEntries={['/service/catalog/services/0']}><Routes>
      <Route path="/service/catalog/services/:id?" element={<LegacyMasterRoute section="basic" />} />
      <Route path="/service/master" element={<div>LIST</div>} />
      <Route path="/service/master/:serviceId" element={<div>EDITOR</div>} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText('LIST')).toBeTruthy();
  });
});
