import { afterEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ patch: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api }));
import { classifyCatalogueInHouse, type CatalogueRow } from '../shared/workspaceApi';
const category: CatalogueRow = { id: 1, name: 'Documents', status: 1, service_scope: null, version: 'category-version' };
const service: CatalogueRow = { id: 2, category_id: 1, name: 'Passport', status: 1, service_scope: null, version: 'service-version', price: '50.00' };
afterEach(() => api.patch.mockReset());
it('classifies parents before services using authenticated audited APIs and original versions', async () => {
  api.patch.mockResolvedValue({});
  await classifyCatalogueInHouse([category], [service]);
  expect(api.patch.mock.calls.map(call => call[0])).toEqual(['/v1/service-manager/catalog/categories/1', '/v1/service-manager/catalog/services/2']);
  expect(api.patch.mock.calls[1][1]).toEqual(expect.objectContaining({ category_id: 1, price: '50.00', version: 'service-version', classify: 'in_house' }));
});
it('stops when a parent classification fails instead of assigning its children', async () => {
  api.patch.mockRejectedValue(new Error('Refresh before saving'));
  await expect(classifyCatalogueInHouse([category], [service])).rejects.toThrow('Refresh before saving');
  expect(api.patch).toHaveBeenCalledTimes(1);
});
it('does not reassign a partner record', async () => {
  await expect(classifyCatalogueInHouse([{ ...category, service_scope: 'partner' }], [])).rejects.toThrow('classification list changed');
  expect(api.patch).not.toHaveBeenCalled();
});
