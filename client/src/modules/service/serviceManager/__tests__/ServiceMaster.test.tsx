import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ list: vi.fn(), categories: vi.fn() }));
vi.mock('../master/masterApi', async importOriginal => ({
  ...await importOriginal<typeof import('../master/masterApi')>(),
  listMaster: mocks.list, masterCategories: mocks.categories,
}));
import ServiceMasterPage from '../master/ServiceMasterPage';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const base = { service_id: 1, variant_name: 'Default', category_id: 1, category_name: 'Tax Filing', provider: 'ETP', service_status: 1, variant_status: 1, updated_at: null, needs_classification: false };
it('shows server-calculated GST pricing, staged changes and enquiry-only rows without a price', async () => {
  mocks.categories.mockResolvedValue([]);
  mocks.list.mockResolvedValue({ page: 1, limit: 25, total: 2, rows: [
    { ...base, variant_id: 1, code: 'IT002', service_name: 'Income Tax Return Filing', variant_title: 'Salary', publication_status: 'published', staged_changes: 1, raw_price: '900.00',
      pricing_mode: 'fixed_price', mrp_excl_gst: '900.00', gst_rate: '18.00', max_reward_redemption: '300.00', govt_fee_type: 'none', govt_fee: null, follow_up_fee_type: 'none', follow_up_fee: null,
      payable_without_redemption: '1062.00', payable_with_max_redemption: '708.00', reward_gain: '60.00', has_additional_fees: false },
    { ...base, variant_id: 2, service_id: 2, code: 'JP021', service_name: 'Succession Certificate', variant_title: 'Succession Certificate', publication_status: 'draft', staged_changes: 0, raw_price: '0.00',
      pricing_mode: 'enquiry_only', payable_without_redemption: null, payable_with_max_redemption: null, needs_classification: false },
  ] });
  render(<MemoryRouter><ServiceMasterPage /></MemoryRouter>);
  const itr = (await screen.findByText('IT002')).closest('tr')!;
  expect(within(itr).getByText(/1,062/)).toBeTruthy();
  expect(within(itr).getByText(/708.*with max redemption/)).toBeTruthy();
  expect(within(itr).getByText('1 staged')).toBeTruthy();
  const enquiry = screen.getByText('JP021').closest('tr')!;
  expect(within(enquiry).getByText('Enquire now')).toBeTruthy();
  expect(within(enquiry).queryByText(/₹\s?0(\.00)?$/)).toBeNull();
  expect(within(enquiry).getByRole('button', { name: 'Publish' })).toBeTruthy();
});
