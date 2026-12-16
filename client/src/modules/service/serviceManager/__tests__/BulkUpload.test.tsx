import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

/** Simple bulk upload: choose a category, upload, review every row, then create. */
const mocks = vi.hoisted(() => ({ get: vi.fn(), categories: vi.fn(), bulk: vi.fn(), download: vi.fn() }));
vi.mock('../../../../common/api/api', () => ({ api: { get: mocks.get, post: vi.fn() } }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  masterCategories: mocks.categories, bulkUpload: mocks.bulk, downloadFile: mocks.download,
}));
import ServiceImportPage from '../master/ServiceImportPage';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const row = (patch: object) => ({ row_number: 2, category: 'Legal', category_id: 2, service: 'Notary', variant: 'Standard', pricing_mode: 'fixed_price', price: '300.00', gst_rate: '18.00', gst_included: false, description: '', errors: [], warnings: [], status: 'new_service', ...patch });

it('checks the file first, shows price and enquiry rows, then creates only the valid rows', async () => {
  const user = userEvent.setup();
  mocks.get.mockResolvedValue({ data: { data: { rows: [], total: 0, page: 1, limit: 10 } } });
  mocks.categories.mockResolvedValue([{ id: 2, name: 'Legal', service_scope: 'in_house', status: 1 }]);
  mocks.download.mockResolvedValue(undefined);
  const rows = [row({}), row({ row_number: 3, variant: 'Will', pricing_mode: 'enquiry_only', price: null, gst_rate: null, status: 'new_variant' }),
    row({ row_number: 4, variant: '', status: 'invalid', errors: ['Enter the variant name.'] })];
  mocks.bulk.mockResolvedValueOnce({ committed: false, rows, summary: { total: 3, new_services: 1, new_variants: 2, existing: 0, invalid: 1, enquiry: 1 } });
  mocks.bulk.mockResolvedValueOnce({ committed: true, rows: rows.map((item, i) => i < 2 ? { ...item, result: 'created', service_code: 'NO001', variant_code: `ST00${i + 1}` } : item),
    summary: { total: 3, new_services: 1, new_variants: 2, existing: 0, invalid: 1, enquiry: 1, created: 2, failed: 0 } });
  render(<MemoryRouter initialEntries={['/service/master-import?category_id=2']}><ServiceImportPage /></MemoryRouter>);

  await user.click(screen.getByRole('button', { name: /Template \(\.xlsx\)/ }));
  expect(mocks.download).toHaveBeenCalledWith(expect.stringMatching(/\/master\/bulk\/template\?format=xlsx$/), 'service-bulk-upload.xlsx');
  await user.click(screen.getByRole('button', { name: /Template \(\.csv\)/ }));
  expect(mocks.download).toHaveBeenCalledWith(expect.stringMatching(/format=csv$/), 'service-bulk-upload.csv');
  const select = await screen.findByRole('combobox', { name: /Category/ }) as HTMLSelectElement;
  await vi.waitFor(() => expect(select.value).toBe('2'));

  const file = new File(['Service name,Variant name'], 'services.csv', { type: 'text/csv' });
  await user.upload(screen.getByLabelText(/File \(\.xlsx or \.csv/), file);
  await user.click(screen.getByRole('button', { name: 'Upload and check' }));
  await vi.waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith(file, '2', false));
  await screen.findAllByText('Price ₹300.00 + GST 18% extra');
  const table = screen.getAllByText('Price ₹300.00 + GST 18% extra')[0].closest('table')!;
  expect(within(table).getAllByText('Price ₹300.00 + GST 18% extra').length).toBeGreaterThan(0);
  expect(within(table).getByText('Enquiry')).toBeTruthy();
  expect(within(table).getByText('Error: Enter the variant name.')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Create 2 variant(s), skip 1 with errors' }));
  expect(mocks.bulk).toHaveBeenLastCalledWith(file, '2', true);
  expect(await screen.findByText(/Created 2 variant\(s\) in 1 new draft service\(s\)/)).toBeTruthy();
  expect(screen.getByText('ST001')).toBeTruthy();
});
