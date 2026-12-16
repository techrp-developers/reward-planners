import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ catalogue: vi.fn(), options: vi.fn(), del: vi.fn(), post: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: { delete: mocks.del, patch: vi.fn(), post: mocks.post, get: vi.fn() } }));
vi.mock('../shared/workspaceApi', async importOriginal => ({
  ...await importOriginal<typeof import('../shared/workspaceApi')>(),
  getCatalogue: mocks.catalogue, catalogueOptions: mocks.options,
}));
import ServiceCatalogPage from '../serviceListings/pages/ServiceCatalogPage';
import LegacyMasterRoute from '../master/LegacyMasterRoute';
// jsdom has no <dialog> modal API; the editor drawer calls showModal()/close().
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
beforeEach(() => { mocks.options.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const page = (name: string, total = 41) => ({ rows: [{ id: 1, name, status: 1, version: '{}' }], page: 1, limit: 20, total });
const mount = () => render(<MemoryRouter initialEntries={['/service/catalog/categories']}><Routes><Route path="/service/catalog/:section" element={<ServiceCatalogPage />} /></Routes></MemoryRouter>);
it('keeps category pagination and links into the category-scoped Service Master', async () => {
  mocks.catalogue.mockImplementation(async kind => page(`${kind} record`)); mount();
  await screen.findByText('categories record');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await vi.waitFor(() => expect(mocks.catalogue.mock.lastCall?.slice(0, 2)).toEqual(['categories', expect.objectContaining({ page: 2 })]));
  expect((await screen.findByRole('link', { name: 'View services' })).getAttribute('href')).toBe('/service/master?category_id=1');
  expect(screen.getByRole('link', { name: 'Add service' }).getAttribute('href')).toBe('/service/master/new?category_id=1');
});
it('preserves the service and variant when opening an old variant URL', async () => {
  mocks.catalogue.mockResolvedValue({ ...page('Variant'), rows: [{ id: 7, service_id: 3 }] });
  function Target() { const location = useLocation(); return <p>{location.pathname + location.search}</p>; }
  render(<MemoryRouter initialEntries={['/service/catalog/variants/7']}><Routes>
    <Route path="/service/catalog/variants/:id" element={<LegacyMasterRoute section="variants" />} />
    <Route path="/service/master/:serviceId" element={<Target />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText('/service/master/3?section=variants&variant_id=7')).toBeTruthy();
  expect(mocks.catalogue).toHaveBeenCalledWith('variants', { id: 7, limit: 1 });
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

it('deletes a record after one confirmation, with an automatic audit reason, then reloads the list', async () => {
  mocks.catalogue.mockResolvedValue(page('Duplicate category'));
  mocks.del.mockResolvedValue({ data: { success: true } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Duplicate category' }));
  await vi.waitFor(() => expect(mocks.del).toHaveBeenCalledWith(expect.stringMatching(/\/catalog\/categories\/1$/), { data: { reason: 'Deleted from Service dashboard', version: '{}' } }));
  expect(await screen.findByText(/Deleted Duplicate category/)).toBeTruthy();
  confirm.mockRestore();
});

it('does nothing when the confirmation is cancelled, and shows why the server refused a record in use', async () => {
  mocks.catalogue.mockResolvedValue(page('Used category'));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  mocks.del.mockRejectedValue(new Error('This category cannot be deleted because it is used by 3 services. Deactivate it instead to keep that history.'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Used category' }));
  expect(mocks.del).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Used category' }));
  expect(await screen.findByText(/used by 3 services/)).toBeTruthy();
  confirm.mockRestore();
});

it('a variant can reuse its service image, keep its own, or upload a new one, with a matching preview', async () => {
  mocks.catalogue.mockResolvedValue({ rows: [{ id: 7, variant_name: 'Two-wheeler', title: 'Two-wheeler licence', service_id: 3, status: 1, version: '{}', image_url: 'public/v7.webp', parent_service_image: 'public/s3.webp' }], page: 1, limit: 20, total: 1 });
  render(<MemoryRouter initialEntries={['/service/catalog/variants']}><Routes><Route path="/service/catalog/:section" element={<ServiceCatalogPage />} /></Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Two-wheeler' }));
  expect(screen.getByAltText('Current image').getAttribute('src')).toContain('v7.webp');
  expect(screen.queryByLabelText(/up to 5 MB/)).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Use service image' }));
  expect(screen.getByAltText('Service image').getAttribute('src')).toContain('s3.webp');
  expect(document.querySelector('input[name="use_service_image"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Upload new image' }));
  expect(screen.getByLabelText(/up to 5 MB/)).toBeTruthy();
  expect(document.querySelector('input[name="use_service_image"]')).toBeNull();
  expect(screen.queryByLabelText(/Change reason/)).toBeNull();
});
it('categories are listed in display order and moved with the arrows; the form has no display-order field', async () => {
  mocks.catalogue.mockResolvedValue({ rows: [{ id: 4, name: 'Tax', status: 1, version: '{}' }, { id: 5, name: 'Legal', status: 1, version: '{}' }], page: 1, limit: 20, total: 2 });
  mocks.post.mockResolvedValue({ data: { data: { moved: true } } });
  mount();
  await screen.findByText('Legal');
  expect(mocks.catalogue.mock.calls[0][1]).toMatchObject({ sort: 'order' });
  expect((screen.getByRole('button', { name: 'Move Tax up' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Move Legal down' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Move Legal up' }));
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/v1/service-manager/catalog/categories/5/move', { direction: 'up' }));
  fireEvent.click(screen.getByRole('button', { name: /Add category/ }));
  expect(await screen.findByText(/New categories are added at the end/)).toBeTruthy();
  expect(screen.queryByRole('spinbutton', { name: /Display order/ })).toBeNull();
});
