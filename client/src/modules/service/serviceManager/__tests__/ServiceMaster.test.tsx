import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ list: vi.fn(), categories: vi.fn(), detail: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: { post: mocks.post, patch: mocks.patch, put: mocks.put, delete: mocks.delete } }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  listMasterServices: mocks.list, masterCategories: mocks.categories, getMasterService: mocks.detail,
  getRewardRuleCapability: async () => ({ can_configure: false }),
}));
import ServiceMasterPage from '../master/ServiceMasterPage';
import ServiceMasterEditor from '../master/ServiceMasterEditor';
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const category = { id: 1, name: 'Tax Filing', service_scope: 'in_house' };

it('lists each in-house service once, using server prices and no zero price for enquiries', async () => {
  mocks.categories.mockResolvedValue([category]);
  mocks.list.mockResolvedValue({
    page: 1, limit: 25, total: 2, rows: [
      { id: 1, service_code: 'IT002', name: 'Income Tax Return Filing', category_name: category.name, variant_count: 2, publication_status: 'published', has_staging: 1, pricing_mode: 'mixed', price_from: '1062.00', rewards_configured: true },
      { id: 2, service_code: 'JP021', name: 'Succession Certificate', category_name: category.name, variant_count: 1, publication_status: 'draft', has_staging: 0, pricing_mode: 'enquiry_only', price_from: null, rewards_configured: false },
    ]
  });
  render(<MemoryRouter initialEntries={['/service/master?category_id=1']}><ServiceMasterPage /></MemoryRouter>);
  const itr = (await screen.findByText('IT002')).closest('tr')!;
  expect(within(itr).getByText(/1,062/)).toBeTruthy();
  expect(within(itr).getByText('Staged changes')).toBeTruthy();
  const enquiry = screen.getByText('JP021').closest('tr')!;
  expect(within(enquiry).getByText('Price on Enquiry')).toBeTruthy();
  expect(within(enquiry).getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/service/master/2');
  expect(screen.getByRole('link', { name: 'Add service' }).getAttribute('href')).toBe('/service/master/new?category_id=1');
  await userEvent.click(within(itr).getByRole('button', { name: 'Delete service Income Tax Return Filing' }));
  expect(await screen.findByText('Unpublish or archive this service before deleting it.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await userEvent.click(within(itr).getByRole('button', { name: 'Archive service Income Tax Return Filing' }));
  expect(await screen.findByText(/Archived services are hidden/)).toBeTruthy();
});

it('shows variant deletion blockers in a dialog with a direct link', async () => {
  mocks.categories.mockResolvedValue([category]);
  mocks.list.mockResolvedValue({ total: 1, rows: [{ id: 8, name: 'Sample', publication_status: 'archived', variant_count: 1, pricing_mode: 'enquiry_only' }] });
  render(<MemoryRouter><ServiceMasterPage /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: 'Delete service Sample' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete service: Sample' });
  expect(within(dialog).getByRole('alert').textContent).toContain('still has 1 variant');
  expect(within(dialog).getByRole('link', { name: 'Manage variants' }).getAttribute('href')).toBe('/service/master/8?section=variants');
  expect(mocks.delete).not.toHaveBeenCalled();
});

it('shows API deletion errors inside the dialog and refreshes after a successful retry', async () => {
  mocks.categories.mockResolvedValue([category]);
  mocks.list.mockResolvedValue({ total: 1, rows: [{ id: 9, name: 'Unused', publication_status: 'draft', variant_count: 0, pricing_mode: 'enquiry_only' }] });
  mocks.delete.mockRejectedValueOnce(new Error('Deletion failed')).mockResolvedValueOnce({ data: { success: true } });
  render(<MemoryRouter><ServiceMasterPage /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: 'Delete service Unused' }));
  expect(mocks.delete).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Permanently delete' }));
  expect(await within(screen.getByRole('dialog')).findByText('Service not deleted')).toBeTruthy();
  const reads = mocks.list.mock.calls.length;
  await userEvent.click(screen.getByRole('button', { name: 'Permanently delete' }));
  expect(await screen.findByText('Deleted service "Unused".')).toBeTruthy();
  expect(mocks.delete).toHaveBeenLastCalledWith('/v1/service-manager/catalog/services/9', { data: { reason: 'Deleted from Service Master' } });
  expect(mocks.list.mock.calls.length).toBeGreaterThan(reads);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('saves a category-prefilled draft before enabling variants, then uses the same basic form to edit it', async () => {
  const user = userEvent.setup();
  const service = { id: 21, version: 'stored-version', name: 'New tax service', category_id: 1, pricing_mode: 'legacy', publication_status: 'draft' };
  mocks.categories.mockResolvedValue([category]);
  mocks.post.mockResolvedValue({ data: { data: { id: service.id } } });
  mocks.patch.mockResolvedValue({ data: { data: service } });
  mocks.detail.mockResolvedValue({ service, variants: [], enquiry_fields: [], order_count: 0 });
  render(<MemoryRouter initialEntries={['/service/master/new?category_id=1']}><Routes>
    <Route path="/service/master/new" element={<ServiceMasterEditor />} />
    <Route path="/service/master/:serviceId" element={<ServiceMasterEditor />} />
  </Routes></MemoryRouter>);
  await screen.findByRole('option', { name: category.name });
  expect((screen.getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value).toBe('1');
  await user.type(screen.getByRole('textbox', { name: 'Service name' }), service.name);
  await user.type(screen.getByRole('textbox', { name: 'Estimated processing days' }), '2-7 days');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByRole('button', { name: 'Add variant' });
  expect(mocks.post).toHaveBeenCalledWith('/v1/service-manager/catalog/services', expect.any(FormData));
  expect((mocks.post.mock.calls[0][1] as FormData).get('workspace')).toBe('service_master');
  expect((mocks.post.mock.calls[0][1] as FormData).get('estimated_days')).toBe('2-7 days');
  await user.click(screen.getByRole('button', { name: 'Add variant' }));
  expect(await screen.findByText(/Created from the variant name/)).toBeTruthy();
  expect((screen.getByRole('textbox', { name: /Variant code/ }) as HTMLInputElement).readOnly).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Basic information' }));
  expect((screen.getByRole('textbox', { name: 'Service name' }) as HTMLInputElement).value).toBe(service.name);
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(mocks.patch).toHaveBeenCalledWith('/v1/service-manager/catalog/services/21', expect.any(FormData));
  expect((mocks.patch.mock.calls[0][1] as FormData).get('version')).toBe('stored-version');
});

it('shows an enquiry-only variant without purchase inputs and opens its enquiry form', async () => {
  const user = userEvent.setup();
  mocks.categories.mockResolvedValue([category]);
  mocks.detail.mockResolvedValue({
    service: { id: 21, name: 'Tax services', category_id: 1, pricing_mode: 'legacy', publication_status: 'draft' },
    variants: [{ id: 8, title: 'Complex filing', pricing_mode: 'enquiry_only', pricing: { pricing_mode: 'enquiry_only' }, staged: [] }],
    enquiry_fields: [], order_count: 0,
  });
  render(<MemoryRouter initialEntries={['/service/master/21?section=pricing&variant_id=8']}><Routes>
    <Route path="/service/master/:serviceId" element={<ServiceMasterEditor />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText(/Price on Enquiry/)).toBeTruthy();
  expect(screen.queryByRole('spinbutton', { name: /Professional fee/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Customer form' }));
  expect(await screen.findByRole('heading', { name: 'Enquiry form' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Add field' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Add field' }));
  await user.type(screen.getByLabelText(/Question/), 'Application type');
  await user.selectOptions(screen.getByLabelText(/Answer type/), 'select');
  await user.click(screen.getByRole('button', { name: 'Save enquiry form' }));
  expect(await screen.findByText('Add the dropdown choices, one per line.')).toBeTruthy();
  expect(mocks.put).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText(/Dropdown choices/), 'Individual\nCompany');
  mocks.put.mockResolvedValue({ data: { success: true } });
  await user.click(screen.getByRole('button', { name: 'Save enquiry form' }));
  expect(await screen.findByText('Enquiry form saved.')).toBeTruthy();
  expect(mocks.put.mock.calls[0][1].fields[0]).toMatchObject({
    label: 'Application type', field_name: 'application_type', field_type: 'select', options_text: 'Individual\nCompany',
  });
});
