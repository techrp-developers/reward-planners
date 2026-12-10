import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ catalogue: vi.fn(), options: vi.fn() }));
vi.mock('../shared/workspaceApi', async importOriginal => ({
  ...await importOriginal<typeof import('../shared/workspaceApi')>(),
  getCatalogue: mocks.catalogue, catalogueOptions: mocks.options,
}));
import ServiceCatalogPage from '../serviceListings/pages/ServiceCatalogPage';
beforeEach(() => { mocks.options.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const page = (name: string, total = 41) => ({ rows: [{ id: 1, name, status: 1, version: '{}' }], page: 1, limit: 20, total });
const mount = () => render(<MemoryRouter initialEntries={['/service/catalog/categories']}><Routes><Route path="/service/catalog/:section" element={<ServiceCatalogPage />} /></Routes></MemoryRouter>);
it('resets pagination when switching catalogue tabs', async () => {
  mocks.catalogue.mockImplementation(async kind => page(`${kind} record`)); mount();
  await screen.findByText('categories record');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await vi.waitFor(() => expect(mocks.catalogue).toHaveBeenLastCalledWith('categories', expect.objectContaining({ page: 2 })));
  fireEvent.click(screen.getByRole('link', { name: 'services' }));
  await screen.findByText('services record');
  expect(mocks.catalogue).toHaveBeenLastCalledWith('services', expect.objectContaining({ page: 1, search: '', status: '' }));
});
it('does not carry a search from categories into variants', async () => {
  mocks.catalogue.mockImplementation(async kind => page(`${kind} record`)); mount();
  await screen.findByText('categories record');
  fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'Insurance' } });
  await vi.waitFor(() => expect(mocks.catalogue).toHaveBeenLastCalledWith('categories', expect.objectContaining({ search: 'Insurance' })));
  fireEvent.click(screen.getByRole('link', { name: 'variants' }));
  await screen.findByText('variants record');
  expect((screen.getByLabelText('Search variants') as HTMLInputElement).value).toBe('');
  expect(mocks.catalogue).toHaveBeenLastCalledWith('variants', expect.objectContaining({ page: 1, search: '' }));
});
it('ignores an older empty search response after a newer result arrives', async () => {
  let resolveOld!: (value: ReturnType<typeof page>) => void;
  mocks.catalogue.mockImplementation(async (_kind, params) => params.search === 'old'
    ? new Promise<ReturnType<typeof page>>(resolve => { resolveOld = resolve; })
    : page(params.search === 'new' ? 'New result' : 'Initial result'));
  mount(); await screen.findByText('Initial result');
  fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'old' } });
  await vi.waitFor(() => expect(resolveOld).toBeTypeOf('function'));
  fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'new' } });
  await screen.findByText('New result');
  await act(async () => { resolveOld({ rows: [], total: 0, page: 1, limit: 20 }); });
  expect(screen.getByText('New result')).toBeTruthy();
  expect(screen.queryByText('No categories found')).toBeNull();
});
